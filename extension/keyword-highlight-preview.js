// keyword-highlight-preview.js — toggle keyword term highlights in the desktop preview iframe
(function () {
  'use strict';

  const BUTTON_GROUP_SELECTOR = 'cb-campaign-preview .e-buttongroup';
  const ANCHOR_SELECTOR = 'cb-highlight-editables-switch';
  const STORAGE_SETTINGS_ENABLED_KEY = 'enableHighlighting';
  const STORAGE_OVERLAY_ACTIVE_KEY = 'gemKeywordHighlightOverlayActive';

  let isActive = false;
  let settingEnabled = true;
  let buttonEl = null;

  function loadSettings(callback) {
    chrome.storage.sync.get({
      [STORAGE_SETTINGS_ENABLED_KEY]: true,
      [STORAGE_OVERLAY_ACTIVE_KEY]: true,
    }, (result) => {
      settingEnabled = result[STORAGE_SETTINGS_ENABLED_KEY] !== false;
      const overlayActive = result[STORAGE_OVERLAY_ACTIVE_KEY] !== false;
      isActive = settingEnabled && overlayActive;
      if (callback) callback();
    });
  }

  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace !== 'sync') return;

    if (changes[STORAGE_SETTINGS_ENABLED_KEY]) {
      settingEnabled = changes[STORAGE_SETTINGS_ENABLED_KEY].newValue !== false;
      if (settingEnabled) {
        chrome.storage.sync.get({ [STORAGE_OVERLAY_ACTIVE_KEY]: true }, (r) => {
          const overlayOn = r[STORAGE_OVERLAY_ACTIVE_KEY] !== false;
          isActive = overlayOn;
          if (buttonEl) buttonEl.classList.toggle('e-btn-active', isActive);
          syncMenuIndicators();
        });
      } else {
        isActive = false;
        if (buttonEl) buttonEl.classList.remove('e-btn-active');
        syncMenuIndicators();
      }
    }

    if (changes[STORAGE_OVERLAY_ACTIVE_KEY] && settingEnabled) {
      isActive = changes[STORAGE_OVERLAY_ACTIVE_KEY].newValue !== false;
      if (buttonEl) buttonEl.classList.toggle('e-btn-active', isActive);
      syncMenuIndicators();
    }
  });

  function syncMenuIndicators() {
    if (typeof window.gemSyncCompactEmailToolsFeatureMenuItems === 'function') {
      window.gemSyncCompactEmailToolsFeatureMenuItems();
    }
  }

  function injectButton() {
    const existing = document.getElementById('keywordHighlightPreviewButton');
    if (existing && existing.isConnected) return;
    buttonEl = null;

    const anchor = document.querySelector(ANCHOR_SELECTOR);
    if (!anchor) return;

    const buttonGroup = anchor.closest('.e-buttongroup');
    if (!buttonGroup) return;

    const wrapper = document.createElement('e-tooltip');
    wrapper.setAttribute('placement', 'bottom');
    wrapper.setAttribute('content', 'Highlight Keywords');
    wrapper.innerHTML =
      '<button id="keywordHighlightPreviewButton" type="button" class="e-btn e-btn-onlyicon e-svgclickfix" aria-description="" aria-label="Highlight Keywords">' +
        '<e-icon icon="ac-on_data_change_alternative"><div aria-hidden="true" class="e-icon-wrapper"><div class="e-icon"></div></div></e-icon>' +
      '</button>';

    const hintsBtn = document.getElementById('textHintsPreviewButton');
    if (hintsBtn && hintsBtn.closest('e-tooltip')) {
      hintsBtn.closest('e-tooltip').insertAdjacentElement('afterend', wrapper);
    } else {
      const linkBtn = document.getElementById('linkHighlightPreviewButton');
      if (linkBtn && linkBtn.closest('e-tooltip')) {
        linkBtn.closest('e-tooltip').insertAdjacentElement('afterend', wrapper);
      } else {
        anchor.insertAdjacentElement('afterend', wrapper);
      }
    }

    buttonEl = wrapper.querySelector('#keywordHighlightPreviewButton');
    buttonEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    });

    if (settingEnabled && isActive) {
      buttonEl.classList.add('e-btn-active');
    }
  }

  function waitForButtonGroup() {
    if (typeof window.gemWatchCampaignPreviewToolbarButton === 'function') {
      window.gemWatchCampaignPreviewToolbarButton('keywordHighlightPreviewButton', injectButton);
      return;
    }

    if (document.querySelector(BUTTON_GROUP_SELECTOR) && document.querySelector(ANCHOR_SELECTOR)) {
      injectButton();
    }
  }

  function toggle() {
    if (!settingEnabled) {
      try {
        chrome.storage.sync.set({ [STORAGE_SETTINGS_ENABLED_KEY]: true });
      } catch (_) {}
      return;
    }

    isActive = !isActive;

    if (buttonEl) {
      buttonEl.classList.toggle('e-btn-active', isActive);
    }

    try {
      chrome.storage.sync.set({ [STORAGE_OVERLAY_ACTIVE_KEY]: isActive });
    } catch (_) {}

    syncMenuIndicators();
  }

  loadSettings(() => {
    waitForButtonGroup();
    syncMenuIndicators();
  });

  window.gemToggleKeywordHighlightPreview = function gemToggleKeywordHighlightPreview() {
    toggle();
    return isActive;
  };

  window.gemIsKeywordHighlightPreviewActive = function gemIsKeywordHighlightPreviewActive() {
    return !!(settingEnabled && isActive);
  };

  window.gemSyncKeywordHighlightPreviewButton = function gemSyncKeywordHighlightPreviewButton() {
    chrome.storage.sync.get({
      [STORAGE_SETTINGS_ENABLED_KEY]: true,
      [STORAGE_OVERLAY_ACTIVE_KEY]: true,
    }, (result) => {
      settingEnabled = result[STORAGE_SETTINGS_ENABLED_KEY] !== false;
      const overlayActive = result[STORAGE_OVERLAY_ACTIVE_KEY] !== false;
      isActive = settingEnabled && overlayActive;
      if (buttonEl) buttonEl.classList.toggle('e-btn-active', isActive);
    });
  };
})();