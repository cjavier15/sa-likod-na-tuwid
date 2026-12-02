(function () {
  let activeWakeLock = null;
  let audioCtx = null;
  let checkinCallback = null;

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  function detectIOS() {
    const ua = window.navigator.userAgent || '';
    const platform = window.navigator.platform || '';
    const maxTouchPoints = window.navigator.maxTouchPoints || 0;
    return /iPad|iPhone|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  }

  function detectStandalone() {
    const navStandalone = window.navigator.standalone === true;
    const mediaStandalone =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    return Boolean(navStandalone || mediaStandalone);
  }

  function getEnvInfo() {
    const isIOS = detectIOS();
    const isStandalone = detectStandalone();
    const supportsPush =
      typeof window !== 'undefined' &&
      'serviceWorker' in window.navigator &&
      'PushManager' in window &&
      'Notification' in window;
    const notificationPermission =
      'Notification' in window ? window.Notification.permission : 'unsupported';

    return JSON.stringify({
      isIOS,
      isStandalone,
      supportsPush,
      notificationPermission,
    });
  }

  async function requestPersistentStorage() {
    try {
      if (window.navigator.storage && typeof window.navigator.storage.persist === 'function') {
        return await window.navigator.storage.persist();
      }
    } catch (_) {}
    return false;
  }

  async function ensurePushSwRegistered() {
    if (!('serviceWorker' in window.navigator)) return null;
    const reg = await window.navigator.serviceWorker.register('./push-sw.js', {
      scope: './',
      updateViaCache: 'none',
    });
    if (reg.installing || reg.waiting) {
      await new Promise((resolve) => {
        const sw = reg.installing || reg.waiting;
        if (!sw || sw.state === 'activated') {
          resolve();
          return;
        }
        sw.addEventListener('statechange', function onChange() {
          if (sw.state === 'activated' || sw.state === 'redundant') {
            sw.removeEventListener('statechange', onChange);
            resolve();
          }
        });
        setTimeout(resolve, 3000);
      });
    }
    return reg;
  }

  async function subscribeWebPush(vapidPublicKey) {
    try {
      const isIOS = detectIOS();
      const isStandalone = detectStandalone();

      if (isIOS && !isStandalone) {
        return JSON.stringify({
          ok: false,
          errorCode: 'IOS_NOT_STANDALONE',
          error:
            'Install Sa Likod na Tuwid to your iPhone Home Screen first (Share -> Add to Home Screen) so Safari enables Push Notifications.',
        });
      }

      if (
        !('serviceWorker' in window.navigator) ||
        !('PushManager' in window) ||
        !('Notification' in window)
      ) {
        return JSON.stringify({
          ok: false,
          errorCode: 'PUSH_UNSUPPORTED',
          error: 'Web Push is not supported in this browser.',
        });
      }

      const permission = await window.Notification.requestPermission();
      if (permission !== 'granted') {
        return JSON.stringify({
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          error: 'Notification permission was not granted.',
        });
      }

      const registration = await ensurePushSwRegistered();
      if (!registration || !registration.pushManager) {
        return JSON.stringify({
          ok: false,
          errorCode: 'SW_UNAVAILABLE',
          error: 'Push service worker could not be activated.',
        });
      }

      let sub = await registration.pushManager.getSubscription();
      if (!sub) {
        sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
        });
      }

      return JSON.stringify({
        ok: true,
        subscription: sub.toJSON(),
      });
    } catch (err) {
      return JSON.stringify({
        ok: false,
        errorCode: 'SUBSCRIBE_FAILED',
        error: err && err.message ? String(err.message) : String(err),
      });
    }
  }

  async function unsubscribeWebPush() {
    try {
      if (!('serviceWorker' in window.navigator)) return true;
      const reg = await window.navigator.serviceWorker.getRegistration('./');
      if (!reg || !reg.pushManager) return true;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        return await sub.unsubscribe();
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function setBadge(count) {
    try {
      if (typeof window.navigator.setAppBadge === 'function') {
        await window.navigator.setAppBadge(count);
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function clearBadge() {
    try {
      if (typeof window.navigator.clearAppBadge === 'function') {
        await window.navigator.clearAppBadge();
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function acquireWakeLock() {
    try {
      if ('wakeLock' in window.navigator && !activeWakeLock) {
        activeWakeLock = await window.navigator.wakeLock.request('screen');
        activeWakeLock.addEventListener('release', () => {
          activeWakeLock = null;
        });
        return true;
      }
    } catch (_) {}
    return false;
  }

  async function releaseWakeLock() {
    try {
      if (activeWakeLock) {
        await activeWakeLock.release();
        activeWakeLock = null;
      }
      return true;
    } catch (_) {
      activeWakeLock = null;
      return false;
    }
  }

  function ensureAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(ctx, freq, startOffset, durationSec, gainPeak) {
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  function playStretchChime(type) {
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return false;
      if (type === 'unlock') {
        return true;
      } else if (type === 'halfway') {
        playTone(ctx, 587.33, 0, 0.16, 0.08);
      } else if (type === 'countdown') {
        playTone(ctx, 523.25, 0, 0.11, 0.07);
      } else if (type === 'complete') {
        playTone(ctx, 523.25, 0, 0.18, 0.09);
        playTone(ctx, 659.25, 0.14, 0.2, 0.09);
        playTone(ctx, 783.99, 0.28, 0.28, 0.09);
      } else {
        // Default start / posture preview chime
        playTone(ctx, 659.25, 0, 0.16, 0.08);
        playTone(ctx, 783.99, 0.12, 0.18, 0.07);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function downloadTextFile(filename, content, mimeType) {
    try {
      const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch (_) {
      return false;
    }
  }

  function registerCheckinListener(cb) {
    checkinCallback = cb;
  }

  async function forceRefreshPwa() {
    try {
      if ('caches' in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((key) => window.caches.delete(key)));
      }
      if ('serviceWorker' in window.navigator) {
        const reg = await window.navigator.serviceWorker.getRegistration('./');
        if (reg && typeof reg.update === 'function') {
          await reg.update().catch(() => {});
        }
      }
    } catch (_) {}
    window.location.reload();
    return true;
  }

  if ('serviceWorker' in window.navigator) {
    window.navigator.serviceWorker.addEventListener('message', (event) => {
      if (event && event.data && event.data.type === 'OPEN_CHECKIN') {
        if (typeof checkinCallback === 'function') {
          checkinCallback();
        }
      }
    });
  }

  window.TuwidPwaBridge = {
    getEnvInfo,
    requestPersistentStorage,
    subscribeWebPush,
    unsubscribeWebPush,
    setBadge,
    clearBadge,
    acquireWakeLock,
    releaseWakeLock,
    playStretchChime,
    downloadTextFile,
    registerCheckinListener,
    forceRefreshPwa,
  };
})();
