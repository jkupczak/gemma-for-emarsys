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

  function patchFetch() {
    if (window.__gemSessionExpiryClockFetchPatched) return;
    window.__gemSessionExpiryClockFetchPatched = true;
    const nativeFetch = window.fetch;
    if (typeof nativeFetch !== 'function') return;

    window.fetch = function gemSessionExpiryFetch(input, init) {
      const url =
        typeof input === 'string'
          ? input
          : input && typeof input.url === 'string'
            ? input.url
            : '';
      const method = String(
        (init && init.method) || (input && input.method) || 'GET'
      ).toUpperCase();
      const watch = method === 'POST' && isClockRefreshUrl(url);

      return nativeFetch.apply(this, arguments).then(function (response) {
        if (watch && response && response.ok) {
          response
            .clone()
            .text()
            .then(handleSuccessfulClockResponse)
            .catch(function () {});
        }
        return response;
      });
    };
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
    fetch('ax_clock_refresh.php', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: body,
    })
      .then(function (res) {
        if (!res.ok) return null;
        return res.text();
      })
      .then(function (text) {
        if (text == null) return;
        handleSuccessfulClockResponse(text);
      })
      .catch(function () {});
  }

  function scheduleVisibilityProbe() {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        probeSessionClock();
      }
    });
  }

  patchFetch();
  patchXHR();
  scheduleVisibilityProbe();

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', probeSessionClock, { once: true });
  } else {
    probeSessionClock();
  }
})();
