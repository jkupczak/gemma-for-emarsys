// session-expired-overlay.js — full-page notice when Suite8 session is no longer valid.
(function initGemSessionExpiredOverlay() {
  'use strict';

  if (window !== window.top) return;
  if (window.__gemSessionExpiredOverlayInstalled) return;
  window.__gemSessionExpiredOverlayInstalled = true;

  const MESSAGE_SOURCE = 'gem-session-expiry-clock';
  const OVERLAY_ID = 'gem-session-expired-overlay';
  const guard = window.gemCampaignTabGuard;

  function isCampaignEditorPage() {
    if (guard && typeof guard.isCampaignEditorPage === 'function') {
      return guard.isCampaignEditorPage();
    }
    try {
      return (
        /contentBlocks(?:\/|%2F)campaign/i.test(window.location.href) &&
        !/gemStripped=true/i.test(window.location.href)
      );
    } catch (_) {
      return false;
    }
  }

  function ensureOverlay() {
    let overlay = document.getElementById(OVERLAY_ID);
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.className = 'gem-session-expired-overlay';
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML =
      '<div class="gem-session-expired-overlay__panel" role="alertdialog" aria-modal="true" aria-labelledby="gem-session-expired-overlay-title">' +
        '<h2 id="gem-session-expired-overlay-title" class="gem-session-expired-overlay__title">' +
          'Your Emarsys session expired' +
        '</h2>' +
        '<p class="gem-session-expired-overlay__body">' +
          'This tab is no longer connected to your login. Changes you make here may not save. ' +
          'Refresh the page to reconnect—if you signed in elsewhere, you can pick up that active session.' +
        '</p>' +
        '<div class="gem-session-expired-overlay__actions">' +
          '<button type="button" class="e-btn e-btn-primary gem-session-expired-overlay__refresh" data-action="refresh">' +
            'Refresh page' +
          '</button>' +
        '</div>' +
      '</div>';

    const mount = function () {
      (document.body || document.documentElement).appendChild(overlay);
      overlay.querySelector('[data-action="refresh"]').addEventListener('click', function () {
        window.location.reload();
      });
    };

    if (document.body) {
      mount();
    } else {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    }

    return overlay;
  }

  function showOverlay() {
    if (!isCampaignEditorPage()) return;
    const overlay = ensureOverlay();
    if (!overlay || !overlay.isConnected) return;
    if (!overlay.hidden) return;

    overlay.hidden = false;
    overlay.setAttribute('aria-hidden', 'false');
    document.documentElement.classList.add('gem-session-expired-overlay-visible');

    if (typeof window.gemLayerRaise === 'function') {
      window.gemLayerRaise(overlay, { tier: 'modal' });
    }

    const refreshBtn = overlay.querySelector('[data-action="refresh"]');
    if (refreshBtn) refreshBtn.focus({ preventScroll: true });
  }

  function hideOverlay() {
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay || overlay.hidden) return;

    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    document.documentElement.classList.remove('gem-session-expired-overlay-visible');

    if (typeof window.gemLayerRelease === 'function') {
      window.gemLayerRelease(overlay);
    }
  }

  function onClockMessage(event) {
    if (!event || !event.data || event.data.source !== MESSAGE_SOURCE) return;
    if (event.data.expired === true) {
      showOverlay();
      return;
    }
    if (event.data.expired === false) {
      hideOverlay();
    }
  }

  window.addEventListener('message', onClockMessage);
})();
