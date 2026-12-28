// language-preview-scroll-restore.js — keep desktop preview scroll position on user language switches
(function () {
  'use strict';

  const DESKTOP_IFRAME_SELECTOR = 'iframe.e-contentblocks-preview__iframe-desktop';
  const MOBILE_IFRAME_SELECTOR = '#gem-mobile-frame iframe, .gem-iframe-wrapper iframe';
  const NEAR_BOTTOM_PX = 48;
  const RESTORE_RETRY_MS = [0, 80, 200, 400];
  const POINTER_SAMPLE_MS = 120;

  const GEM_LANGUAGE_PREVIEW_SCROLL_RESTORE_KEY = 'gemLanguagePreviewScrollRestoreEnabled';

  let enabled = true;
  let programmaticDepth = 0;
  let pendingRestore = null;
  let restoreScheduled = false;
  let restoreGeneration = 0;

  let lastClickedBlockId = '';
  let lastPointerInIframe = null;
  let pointerSampleTimer = 0;
  let iframeListenersDoc = null;

  function getCampaignTabKey() {
    try {
      const match = window.location.search.match(/[?&]id=(\d+)/);
      return match ? match[1] : '';
    } catch (_) {
      return '';
    }
  }

  function isCampaignEditorPage() {
    try {
      return /contentBlocks(?:\/|%2F)campaign/i.test(window.location.href);
    } catch (_) {
      return false;
    }
  }

  function loadEnabledSetting() {
    if (!chrome || !chrome.storage || !chrome.storage.sync) {
      enabled = true;
      return;
    }
    chrome.storage.sync.get({ [GEM_LANGUAGE_PREVIEW_SCROLL_RESTORE_KEY]: true }, (res) => {
      if (chrome.runtime && chrome.runtime.lastError) return;
      enabled = res[GEM_LANGUAGE_PREVIEW_SCROLL_RESTORE_KEY] !== false;
    });
  }

  function getDesktopPreviewIframe() {
    try {
      return document.querySelector(DESKTOP_IFRAME_SELECTOR);
    } catch (_) {
      return null;
    }
  }

  function getPreviewContent() {
    const container = document.querySelector('vce-iframes-container');
    if (!container) return '';
    return String(container.getAttribute('content') || '');
  }

  function getScrollMetrics(doc, win) {
    if (!doc || !win) return null;
    const el = doc.documentElement;
    const body = doc.body;
    const scrollHeight = Math.max(el.scrollHeight || 0, body?.scrollHeight || 0, 1);
    const clientHeight = el.clientHeight || win.innerHeight || 1;
    const scrollY = win.scrollY || el.scrollTop || body?.scrollTop || 0;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    return { scrollY, scrollHeight, clientHeight, maxScroll };
  }

  function cssEscape(value) {
    const raw = String(value || '');
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(raw);
    return raw.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function resolveBlockIdFromNode(node) {
    if (!node || !node.closest) return '';
    const el = node.closest('[e-block-id]');
    if (!el) return '';
    return String(el.getAttribute('e-block-id') || '').trim();
  }

  function blockAtPointer(iframe, pointer) {
    if (!iframe || !pointer) return '';
    try {
      const doc = iframe.contentDocument;
      const win = iframe.contentWindow;
      if (!doc || !win) return '';
      const node = doc.elementFromPoint(pointer.x, pointer.y);
      return resolveBlockIdFromNode(node);
    } catch (_) {
      return '';
    }
  }

  function measureBlockViewportTop(iframe, blockId) {
    if (!iframe || !blockId) return null;
    try {
      const doc = iframe.contentDocument;
      const win = iframe.contentWindow;
      if (!doc || !win) return null;
      const escaped = cssEscape(blockId);
      const el =
        doc.querySelector('[e-block-id="' + escaped + '"][e-block]') ||
        doc.querySelector('[e-block-id="' + escaped + '"]');
      if (!el) return null;
      return el.getBoundingClientRect().top;
    } catch (_) {
      return null;
    }
  }

  function captureScrollState() {
    const iframe = getDesktopPreviewIframe();
    if (!iframe) return null;
    let doc;
    let win;
    try {
      doc = iframe.contentDocument;
      win = iframe.contentWindow;
    } catch (_) {
      return null;
    }
    if (!doc || !win) return null;

    const metrics = getScrollMetrics(doc, win);
    if (!metrics) return null;

    let blockId = blockAtPointer(iframe, lastPointerInIframe) || lastClickedBlockId;
    let blockViewportTop = blockId ? measureBlockViewportTop(iframe, blockId) : null;

    const ratio = metrics.maxScroll > 0 ? metrics.scrollY / metrics.maxScroll : 0;
    const nearBottom =
      metrics.maxScroll > 0 && metrics.scrollY >= metrics.maxScroll - NEAR_BOTTOM_PX;

    return {
      ratio,
      nearBottom,
      blockId: blockId || '',
      blockViewportTop:
        blockViewportTop != null && Number.isFinite(blockViewportTop) ? blockViewportTop : null,
    };
  }

  function applyScrollToDoc(doc, win, targetScrollY) {
    const metrics = getScrollMetrics(doc, win);
    if (!metrics) return 0;
    const y = Math.max(0, Math.min(metrics.maxScroll, Math.round(targetScrollY)));
    try {
      win.scrollTo(0, y);
    } catch (_) {}
    try {
      if (doc.documentElement) doc.documentElement.scrollTop = y;
      if (doc.body) doc.body.scrollTop = y;
    } catch (_) {}
    return y;
  }

  function restoreDesktopScroll(state) {
    const iframe = getDesktopPreviewIframe();
    if (!iframe || !state) return;
    let doc;
    let win;
    try {
      doc = iframe.contentDocument;
      win = iframe.contentWindow;
    } catch (_) {
      return;
    }
    if (!doc || !win) return;

    const metrics = getScrollMetrics(doc, win);
    if (!metrics) return;

    let targetScroll = null;

    if (state.blockId && state.blockViewportTop != null) {
      const escaped = cssEscape(state.blockId);
      const el =
        doc.querySelector('[e-block-id="' + escaped + '"][e-block]') ||
        doc.querySelector('[e-block-id="' + escaped + '"]');
      if (el) {
        const topAtZero = el.getBoundingClientRect().top + (win.scrollY || 0);
        targetScroll = topAtZero - state.blockViewportTop;
      }
    }

    if (targetScroll == null || !Number.isFinite(targetScroll)) {
      targetScroll = state.nearBottom
        ? metrics.maxScroll
        : Math.round((state.ratio || 0) * metrics.maxScroll);
    }

    applyScrollToDoc(doc, win, targetScroll);

    const after = getScrollMetrics(doc, win);
    const syncRatio =
      after && after.maxScroll > 0 ? after.scrollY / after.maxScroll : state.ratio || 0;
    const syncNearBottom =
      after && after.maxScroll > 0 && after.scrollY >= after.maxScroll - NEAR_BOTTOM_PX;
    syncMobileScroll(syncRatio, syncNearBottom);
  }

  function syncMobileScroll(ratio, nearBottom) {
    let mobileIframe;
    try {
      mobileIframe = document.querySelector(MOBILE_IFRAME_SELECTOR);
    } catch (_) {
      mobileIframe = null;
    }
    if (!mobileIframe) return;
    let doc;
    let win;
    try {
      doc = mobileIframe.contentDocument;
      win = mobileIframe.contentWindow;
    } catch (_) {
      return;
    }
    if (!doc || !win) return;
    const metrics = getScrollMetrics(doc, win);
    if (!metrics) return;
    const target = nearBottom ? metrics.maxScroll : Math.round((ratio || 0) * metrics.maxScroll);
    applyScrollToDoc(doc, win, target);
  }

  function runRestoreAttempts(state) {
    RESTORE_RETRY_MS.forEach((delay) => {
      setTimeout(() => restoreDesktopScroll(state), delay);
    });
  }

  async function finishPendingRestore() {
    const job = pendingRestore;
    if (!job || !enabled) {
      restoreScheduled = false;
      return;
    }
    if (job.campaignKey && job.campaignKey !== getCampaignTabKey()) {
      pendingRestore = null;
      restoreScheduled = false;
      return;
    }

    const generation = job.generation;
    pendingRestore = null;

    if (typeof window.gemWaitForEditorPreviewReady === 'function') {
      try {
        await window.gemWaitForEditorPreviewReady(
          job.targetLocale,
          job.previousContent,
          true
        );
      } catch (_) {
        return;
      }
    } else {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    if (generation !== restoreGeneration) {
      restoreScheduled = !!pendingRestore;
      if (pendingRestore) void finishPendingRestore();
      else restoreScheduled = false;
      return;
    }

    runRestoreAttempts(job.state);
    restoreScheduled = !!pendingRestore;
    if (pendingRestore) void finishPendingRestore();
    else restoreScheduled = false;
  }

  function scheduleRestoreAfterSwitch(targetLocale, previousContent, state) {
    restoreGeneration += 1;
    const generation = restoreGeneration;
    pendingRestore = {
      generation,
      campaignKey: getCampaignTabKey(),
      targetLocale: String(targetLocale || ''),
      previousContent: String(previousContent || ''),
      state,
    };
    if (restoreScheduled) return;
    restoreScheduled = true;
    void finishPendingRestore();
  }

  function onIframeClick(event) {
    const blockId = resolveBlockIdFromNode(event.target);
    if (blockId) lastClickedBlockId = blockId;
  }

  function onIframeMouseMove(event) {
    if (pointerSampleTimer) return;
    pointerSampleTimer = setTimeout(() => {
      pointerSampleTimer = 0;
    }, POINTER_SAMPLE_MS);
    lastPointerInIframe = { x: event.clientX, y: event.clientY };
  }

  function bindIframePreviewListeners() {
    const iframe = getDesktopPreviewIframe();
    if (!iframe) return;
    let doc;
    try {
      doc = iframe.contentDocument;
    } catch (_) {
      return;
    }
    if (!doc || doc === iframeListenersDoc) return;
    if (iframeListenersDoc) {
      try {
        iframeListenersDoc.removeEventListener('click', onIframeClick, true);
        iframeListenersDoc.removeEventListener('mousemove', onIframeMouseMove, true);
      } catch (_) {}
    }
    iframeListenersDoc = doc;
    doc.addEventListener('click', onIframeClick, true);
    doc.addEventListener('mousemove', onIframeMouseMove, true);
  }

  window.gemSetProgrammaticLanguageSwitch = function gemSetProgrammaticLanguageSwitch(active) {
    if (active) programmaticDepth += 1;
    else programmaticDepth = Math.max(0, programmaticDepth - 1);
  };

  window.gemPrepareLanguagePreviewScrollRestore = function gemPrepareLanguagePreviewScrollRestore() {
    if (!enabled || !isCampaignEditorPage()) return;
    if (programmaticDepth > 0) return;

    bindIframePreviewListeners();

    const state = captureScrollState();
    if (!state) return;

    const selected = getSelectedLanguageValue();
    scheduleRestoreAfterSwitch(selected, getPreviewContent(), state);
  };

  function getSelectedLanguageValue() {
    const selector = document.querySelector('vce-languages-selector');
    if (!selector) return '';
    const options = selector.querySelectorAll('e-select-option');
    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      if (!opt) continue;
      const attr = opt.getAttribute && opt.getAttribute('selected');
      const isSelected =
        attr === 'true' ||
        attr === 'selected' ||
        (attr === '' && opt.hasAttribute('selected')) ||
        opt.selected === true;
      if (!isSelected) continue;
      return String(opt.getAttribute('value') || opt.id || '').trim();
    }
    return '';
  }

  function init() {
    if (!isCampaignEditorPage()) return;
    loadEnabledSetting();

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync' || !changes[GEM_LANGUAGE_PREVIEW_SCROLL_RESTORE_KEY]) return;
        enabled = changes[GEM_LANGUAGE_PREVIEW_SCROLL_RESTORE_KEY].newValue !== false;
      });
    } catch (_) {}

    bindIframePreviewListeners();

    if (typeof window.gemDomWatchSubscribe === 'function') {
      window.gemDomWatchSubscribe(() => bindIframePreviewListeners());
    }

    const container = document.querySelector('vce-iframes-container');
    if (container && typeof window.gemDomWatchObserveAttributes === 'function') {
      window.gemDomWatchObserveAttributes(container, () => bindIframePreviewListeners(), ['content']);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();