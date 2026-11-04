// gem-preview-overlay-scheduler.js — one MutationObserver + resize-driven refresh for desktop preview overlays.
(function initGemPreviewOverlayScheduler() {
  'use strict';

  if (window.gemPreviewOverlayScheduler) return;

  const IFRAME_SELECTOR = 'iframe.e-contentblocks-preview__iframe-desktop';
  const PEEK_CLASS = 'gem-iframe-overlay-peek';
  const DEBOUNCE_IDLE_MS = 150;
  const DEBOUNCE_BURST_MS = 280;
  const BURST_RESET_MS = 450;

  const registrants = new Map();
  let currentIframe = null;
  let mutationObserver = null;
  let lifecycleUnsub = null;
  let resizeHandler = null;
  let contentRefreshTimer = null;
  let contentRefreshRaf = null;
  let iframeIntersectionObserver = null;
  let iframeVisible = true;
  let textMutationBurst = false;
  let burstResetTimer = null;

  /** @type {{ full: boolean, characterData: boolean, structural: boolean }} */
  let pendingRefresh = { full: false, characterData: false, structural: false };

  function anyRegistrantActive() {
    for (const reg of registrants.values()) {
      try {
        if (reg.isEnabled && reg.isEnabled()) return true;
      } catch (_) {}
    }
    return false;
  }

  function resetPendingRefresh() {
    pendingRefresh = { full: false, characterData: false, structural: false };
  }

  function isOptionPeekActive(doc) {
    try {
      const html = doc && doc.documentElement;
      return !!(html && html.classList.contains(PEEK_CLASS));
    } catch (_) {
      return false;
    }
  }

  function isGemOverlayElement(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.id && el.id.startsWith('gem-')) return true;
    if (el.classList) {
      for (const cls of el.classList) {
        if (cls.startsWith('gem-')) return true;
      }
    }
    return false;
  }

  function isInsideGemOverlay(node) {
    let el = node && node.nodeType === Node.ELEMENT_NODE ? node : node && node.parentElement;
    while (el) {
      if (el.id && el.id.startsWith('gem-')) return true;
      el = el.parentElement;
    }
    return false;
  }

  function isMceChromeClassMutation(mutation) {
    if (mutation.type !== 'attributes' || mutation.attributeName !== 'class') return false;
    const el = mutation.target;
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.classList && el.classList.contains('mce-content-body')) return true;
    try {
      return !!(el.closest && el.closest('.mce-content-body'));
    } catch (_) {
      return false;
    }
  }

  function isIgnorableAttributeMutation(mutation) {
    if (mutation.type !== 'attributes') return false;
    const name = mutation.attributeName;
    if (!name) return true;
    if (name === 'class') return isMceChromeClassMutation(mutation);
    if (
      name === 'contenteditable' ||
      name === 'spellcheck' ||
      name === 'aria-hidden' ||
      name === 'data-mce-selected' ||
      name === 'data-mce-bogus' ||
      name === 'data-mce-style'
    ) {
      return true;
    }
    if (name.startsWith('data-mce-')) return true;
    return false;
  }

  function classifyMutationBatch(mutations) {
    const result = { characterData: false, structural: false };
    for (const m of mutations) {
      if (isInsideGemOverlay(m.target)) continue;

      if (m.type === 'childList') {
        const hasNonGemNode = (nodes) =>
          Array.from(nodes).some((n) => n.nodeType === Node.ELEMENT_NODE && !isGemOverlayElement(n));
        if (hasNonGemNode(m.addedNodes) || hasNonGemNode(m.removedNodes)) {
          result.structural = true;
        }
        continue;
      }

      if (m.type === 'characterData') {
        result.characterData = true;
        continue;
      }

      if (m.type === 'attributes' && !isIgnorableAttributeMutation(m)) {
        result.structural = true;
      }
    }
    return result;
  }

  function mutationBatchIsIgnorable(mutations) {
    const c = classifyMutationBatch(mutations);
    return !c.characterData && !c.structural;
  }

  function mergePendingRefresh(classification, full) {
    if (full) pendingRefresh.full = true;
    if (classification.characterData) pendingRefresh.characterData = true;
    if (classification.structural) pendingRefresh.structural = true;
  }

  function registrantShouldRefresh(reg, snapshot) {
    if (snapshot.full) return true;

    const onText = reg.refreshOnTextMutations !== false;
    const onStructural = reg.refreshOnStructuralMutations !== false;

    if (snapshot.structural && onStructural) return true;
    if (snapshot.characterData && onText) return true;
    return false;
  }

  function getRefreshDelayMs() {
    if (pendingRefresh.full) return DEBOUNCE_IDLE_MS;
    if (pendingRefresh.structural) return DEBOUNCE_IDLE_MS;
    if (pendingRefresh.characterData && textMutationBurst) return DEBOUNCE_BURST_MS;
    return DEBOUNCE_IDLE_MS;
  }

  function markTextMutationBurst() {
    textMutationBurst = true;
    if (burstResetTimer) clearTimeout(burstResetTimer);
    burstResetTimer = setTimeout(() => {
      burstResetTimer = null;
      textMutationBurst = false;
    }, BURST_RESET_MS);
  }

  function runContentRefresh() {
    contentRefreshRaf = null;
    const iframe = currentIframe;
    if (!iframe || !iframe.isConnected) return;
    if (!iframeVisible) return;

    let doc;
    try {
      doc = iframe.contentDocument;
    } catch (_) {
      return;
    }
    if (!doc || !doc.body) return;
    if (isOptionPeekActive(doc)) {
      resetPendingRefresh();
      return;
    }

    const snapshot = {
      full: pendingRefresh.full,
      characterData: pendingRefresh.characterData,
      structural: pendingRefresh.structural,
    };
    resetPendingRefresh();

    for (const reg of registrants.values()) {
      if (!reg.isEnabled || !reg.isEnabled()) continue;
      if (!registrantShouldRefresh(reg, snapshot)) continue;
      try {
        reg.onRefresh(iframe, snapshot);
      } catch (_) {}
    }
  }

  function queueContentRefreshRun() {
    if (contentRefreshRaf) return;
    contentRefreshRaf = requestAnimationFrame(runContentRefresh);
  }

  function flushContentRefreshTimer() {
    contentRefreshTimer = null;
    queueContentRefreshRun();
  }

  function scheduleContentRefresh(options) {
    const full = !!(options && options.full);
    if (full) {
      pendingRefresh.full = true;
    }

    if (contentRefreshTimer) clearTimeout(contentRefreshTimer);
    contentRefreshTimer = setTimeout(flushContentRefreshTimer, getRefreshDelayMs());
  }

  function noteMutationBatch(mutations) {
    const classification = classifyMutationBatch(mutations);
    if (!classification.characterData && !classification.structural) return;

    mergePendingRefresh(classification, false);
    if (classification.characterData && !classification.structural) {
      markTextMutationBurst();
    } else if (classification.structural) {
      textMutationBurst = false;
    }
    scheduleContentRefresh();
  }

  function disconnectMutationObserver() {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
  }

  function detachResizeListener() {
    if (resizeHandler && currentIframe) {
      try {
        const win = currentIframe.contentWindow;
        if (win) win.removeEventListener('resize', resizeHandler);
      } catch (_) {}
    }
    resizeHandler = null;
  }

  function detachVisibilityObserver() {
    if (iframeIntersectionObserver) {
      iframeIntersectionObserver.disconnect();
      iframeIntersectionObserver = null;
    }
    iframeVisible = true;
  }

  function attachVisibilityObserver(iframe) {
    detachVisibilityObserver();
    if (!iframe || typeof IntersectionObserver === 'undefined') {
      iframeVisible = true;
      return;
    }

    iframeIntersectionObserver = new IntersectionObserver((entries) => {
      const entry = entries[0];
      const visible = !!(entry && entry.isIntersecting && entry.intersectionRatio > 0);
      if (visible && !iframeVisible) {
        iframeVisible = true;
        scheduleContentRefresh({ full: true });
      } else {
        iframeVisible = visible;
      }
    }, { threshold: 0 });

    try {
      iframeIntersectionObserver.observe(iframe);
      iframeVisible = true;
    } catch (_) {
      iframeVisible = true;
    }
  }

  function cancelScheduledRefresh() {
    if (contentRefreshTimer) {
      clearTimeout(contentRefreshTimer);
      contentRefreshTimer = null;
    }
    if (contentRefreshRaf) {
      cancelAnimationFrame(contentRefreshRaf);
      contentRefreshRaf = null;
    }
    if (burstResetTimer) {
      clearTimeout(burstResetTimer);
      burstResetTimer = null;
    }
    textMutationBurst = false;
    resetPendingRefresh();
  }

  function bindIframe(iframe) {
    currentIframe = iframe;
    const doc = iframe.contentDocument;
    if (!doc || !doc.body) return;

    attachVisibilityObserver(iframe);

    disconnectMutationObserver();
    mutationObserver = new MutationObserver((mutations) => {
      if (iframe !== currentIframe) return;
      if (mutationBatchIsIgnorable(mutations)) return;
      noteMutationBatch(mutations);
    });

    mutationObserver.observe(doc.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });

    detachResizeListener();
    const win = iframe.contentWindow;
    if (win) {
      resizeHandler = () => scheduleContentRefresh({ full: true });
      win.addEventListener('resize', resizeHandler);
    }

    scheduleContentRefresh({ full: true });
  }

  function waitForIframeReady(callback) {
    const iframe = document.querySelector(IFRAME_SELECTOR);
    if (!iframe) return;
    const doc = iframe.contentDocument;
    if (!doc || !doc.body) {
      if (typeof window.gemDomWatchWaitFor === 'function') {
        window.gemDomWatchWaitFor(IFRAME_SELECTOR, function () {
          waitForIframeReady(callback);
        });
      }
      return;
    }
    callback(iframe);
  }

  function syncIframeBinding() {
    if (!anyRegistrantActive()) {
      disconnectMutationObserver();
      detachResizeListener();
      detachVisibilityObserver();
      currentIframe = null;
      cancelScheduledRefresh();
      return;
    }

    const iframe = document.querySelector(IFRAME_SELECTOR);
    if (!iframe) {
      disconnectMutationObserver();
      detachResizeListener();
      detachVisibilityObserver();
      currentIframe = null;
      cancelScheduledRefresh();
      return;
    }

    if (iframe !== currentIframe || !mutationObserver) {
      waitForIframeReady(bindIframe);
    }
  }

  function ensureLifecycleWatch() {
    if (lifecycleUnsub || typeof window.gemDomWatchSubscribe !== 'function') return;
    lifecycleUnsub = window.gemDomWatchSubscribe(syncIframeBinding);
  }

  window.gemPreviewOverlayScheduler = {
    register(id, registration) {
      if (!id || !registration || typeof registration.onRefresh !== 'function') return;
      registrants.set(String(id), registration);
      ensureLifecycleWatch();
      syncIframeBinding();
    },

    unregister(id) {
      registrants.delete(String(id));
      syncIframeBinding();
    },

    notifyActiveStateChanged() {
      syncIframeBinding();
      if (anyRegistrantActive() && currentIframe) {
        scheduleContentRefresh({ full: true });
      }
    },

    scheduleContentRefresh(options) {
      scheduleContentRefresh(options || { full: true });
    },

    getCurrentIframe() {
      return currentIframe;
    },
  };
})();
