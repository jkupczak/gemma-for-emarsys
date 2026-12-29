// session-expiry-clock-bridge.js — MAIN world: detect Suite8 session expiry via ax_clock_refresh.php.
(function initGemSessionExpiryClockBridge() {
  'use strict';

  if (window.__gemSessionExpiryClockBridgeInstalled) return;
  window.__gemSessionExpiryClockBridgeInstalled = true;

  const MESSAGE_SOURCE = 'gem-session-expiry-clock';

  function isClockRefreshUrl(rawUrl) {
    try {
      const url = new URL(String(rawUrl || ''), window.location.href);
      if (!/\.emarsys\.net$/i.test(url.hostname)) return false;
      return /ax_clock_refresh\.php$/i.test(url.pathname);
    } catch (_) {
      const s = String(rawUrl || '');
      return /ax_clock_refresh\.php/i.test(s);
    }
  }

  function publishClockBody(bodyText) {
    const expired = String(bodyText == null ? '' : bodyText).trim() === '';
    const payload = {
      source: MESSAGE_SOURCE,
      expired: expired,
      at: Date.now(),
    };
    try {
      if (window.top && window.top !== window) {
        window.top.postMessage(payload, '*');
      } else {
        window.postMessage(payload, '*');
      }
    } catch (_) {
      try {
        window.postMessage(payload, '*');
      } catch (_) {}
    }
  }

  function handleSuccessfulClockResponse(bodyText) {
    publishClockBody(bodyText);
  }

  function patchXHR() {
    if (window.__gemSessionExpiryClockXhrPatched) return;
    window.__gemSessionExpiryClockXhrPatched = true;

    const XHR = window.XMLHttpRequest;
    if (!XHR || !XHR.prototype) return;

    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;

    XHR.prototype.open = function (method, url) {
      this._gemClockRefreshUrl = url;
      this._gemClockRefreshMethod = String(method || 'GET').toUpperCase();
      return origOpen.apply(this, arguments);
    };

    XHR.prototype.send = function () {
      const xhr = this;
      const watch =
        xhr._gemClockRefreshMethod === 'POST' &&
        isClockRefreshUrl(xhr._gemClockRefreshUrl);

      if (watch) {
        xhr.addEventListener('load', function () {
          if (xhr.status >= 200 && xhr.status < 300) {
            handleSuccessfulClockResponse(xhr.responseText);
          }
        });
      }

      return origSend.apply(this, arguments);
    };
  }

  function resolveSessionId() {
    try {
      const fromUrl = new URL(window.location.href).searchParams.get('session_id');
      if (fromUrl && String(fromUrl).trim()) return String(fromUrl).trim();
    } catch (_) {}

    try {
      const inputs = document.querySelectorAll('input[name="session_id"], [name*="session_id"]');
      for (let i = 0; i < inputs.length; i++) {
        const val = String(inputs[i].value || '').trim();
        if (val) return val;
      }
    } catch (_) {}

    try {
      const match = String(document.URL || '').match(/session_id=([\w]+)/);
      if (match && match[1]) return match[1];
    } catch (_) {}

    return '';
  }

  function probeSessionClock() {
    const sessionId = resolveSessionId();
    if (!sessionId) return;

    const body = 'session_id=' + encodeURIComponent(sessionId);
    const XHR = window.XMLHttpRequest;
    if (!XHR) return;

    const xhr = new XHR();
    xhr.open('POST', 'ax_clock_refresh.php', true);
    try {
      xhr.withCredentials = true;
    } catch (_) {}
    xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded; charset=UTF-8');
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.addEventListener('load', function () {
      if (xhr.status >= 200 && xhr.status < 300) {
        handleSuccessfulClockResponse(xhr.responseText);
      }
    });
    xhr.send(body);
  }

  function scheduleVisibilityProbe() {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        probeSessionClock();
      }
    });
  }

  patchXHR();
  scheduleVisibilityProbe();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', probeSessionClock, { once: true });
  } else {
    probeSessionClock();
  }
})();
