// gem-dom-watch.js
// Single shared MutationObserver for document-tree changes. Subscribers run once per frame.
(function () {
  try {
    if (window.__gemDomWatchInstalled) return;
    window.__gemDomWatchInstalled = true;

    /** @type {Map<number, { fn: Function, filter: ((m: MutationRecord[]) => MutationRecord[]) | null }>} */
    const subscribers = new Map();
    let nextId = 1;
    /** @type {MutationObserver | null} */
    let rootObserver = null;
    let flushScheduled = false;
    let rafId = 0;
    let timeoutId = 0;
    /** @type {MutationRecord[]} */
    let pendingMutations = [];

    function clearFlushTimers() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = 0;
      }
    }

    function flushPending() {
      flushScheduled = false;
      clearFlushTimers();
      const batch = pendingMutations;
      pendingMutations = [];
      if (!batch.length) return;
      subscribers.forEach(function (entry) {
        try {
          const slice = entry.filter ? entry.filter(batch) : batch;
          if (slice.length) entry.fn(slice, batch);
        } catch (_) {}
      });
    }

    function scheduleFlush() {
      if (flushScheduled) return;
      flushScheduled = true;
      // rAF is paused (and may never run) while the tab is in the background.
      // Pair it with setTimeout so mutations still deliver on background page loads.
      if (typeof document !== "undefined" && document.hidden) {
        timeoutId = setTimeout(flushPending, 0);
        return;
      }
      let completed = false;
      const run = function () {
        if (completed) return;
        completed = true;
        flushPending();
      };
      rafId = requestAnimationFrame(run);
      timeoutId = setTimeout(run, 16);
    }

    function ensureRootObserver() {
      if (rootObserver) return;
      const root = document.documentElement || document.body;
      if (!root) {
        document.addEventListener("DOMContentLoaded", ensureRootObserver, { once: true });
        return;
      }
      rootObserver = new MutationObserver(function (mutations) {
        if (mutations.length) pendingMutations.push.apply(pendingMutations, mutations);
        scheduleFlush();
      });
      rootObserver.observe(root, { childList: true, subtree: true });
    }

    function maybeTeardownRootObserver() {
      if (subscribers.size > 0 || rootObserver == null) return;
      rootObserver.disconnect();
      rootObserver = null;
      pendingMutations = [];
      flushScheduled = false;
      clearFlushTimers();
    }

    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", function () {
        if (document.hidden) {
          // Tab went background with a pending rAF — ensure a timeout path exists.
          if (flushScheduled && pendingMutations.length && !timeoutId) {
            if (rafId) {
              cancelAnimationFrame(rafId);
              rafId = 0;
            }
            timeoutId = setTimeout(flushPending, 0);
          }
          return;
        }
        if (pendingMutations.length || flushScheduled) flushPending();
      });
    }

    /**
     * Subscribe to batched document-tree mutations (one callback per animation frame).
     * @param {function(MutationRecord[], MutationRecord[]): void} fn
     * @param {{ filter?: function(MutationRecord[]): MutationRecord[] }} [options]
     * @returns {function(): void} unsubscribe
     */
    window.gemDomWatchSubscribe = function gemDomWatchSubscribe(fn, options) {
      if (typeof fn !== "function") return function () {};
      const id = nextId++;
      const filter = options && typeof options.filter === "function" ? options.filter : null;
      subscribers.set(id, { fn: fn, filter: filter });
      ensureRootObserver();
      return function unsubscribe() {
        subscribers.delete(id);
        maybeTeardownRootObserver();
      };
    };

    /**
     * Run callback once when selector matches; uses shared observer until found.
     * @param {string} selector
     * @param {function(Element): void} callback
     * @param {{ root?: ParentNode }} [options]
     * @returns {function(): void} cancel (no-op after match)
     */
    window.gemDomWatchWaitFor = function gemDomWatchWaitFor(selector, callback, options) {
      const root = (options && options.root) || document;
      const sel = String(selector || "").trim();
      if (!sel || typeof callback !== "function") return function () {};

      function query() {
        try {
          return root.querySelector(sel);
        } catch (_) {
          return null;
        }
      }

      const existing = query();
      if (existing) {
        callback(existing);
        return function () {};
      }

      let cancelled = false;
      const unsub = window.gemDomWatchSubscribe(function () {
        if (cancelled) return;
        const el = query();
        if (!el) return;
        cancelled = true;
        unsub();
        callback(el);
      });

      return function cancel() {
        cancelled = true;
        unsub();
      };
    };

    /**
     * Narrow attribute observer on a specific element (not shared — cheap when targeted).
     * @param {Element} target
     * @param {function(MutationRecord[]): void} callback
     * @param {string[]} [attributeFilter]
     * @returns {function(): void} disconnect
     */
    window.gemDomWatchObserveAttributes = function gemDomWatchObserveAttributes(
      target,
      callback,
      attributeFilter
    ) {
      if (!target || typeof callback !== "function") return function () {};
      const obs = new MutationObserver(function (mutations) {
        callback(mutations);
      });
      const opts = { attributes: true, attributeOldValue: true };
      if (Array.isArray(attributeFilter) && attributeFilter.length) {
        opts.attributeFilter = attributeFilter;
      }
      obs.observe(target, opts);
      return function () {
        obs.disconnect();
      };
    };

    /**
     * Filter helper: true when mutation batch includes structural DOM changes.
     * @param {MutationRecord[]} mutations
     * @returns {boolean}
     */
    window.gemDomWatchHasStructuralChange = function gemDomWatchHasStructuralChange(mutations) {
      return mutations.some(function (m) {
        return (
          m.type === "childList" &&
          (m.addedNodes.length > 0 || m.removedNodes.length > 0)
        );
      });
    };

    const GEM_PREVIEW_TOOLBAR_GROUP_SEL = "cb-campaign-preview .e-buttongroup";
    const GEM_PREVIEW_TOOLBAR_ANCHOR_SEL = "cb-highlight-editables-switch";

    /**
     * Re-inject a campaign preview toolbar control when Emarsys rebuilds the header
     * (e.g. Live Editor ↔ Inbox Preview). Calls injectFn while anchor + group exist
     * and buttonId is missing or detached.
     * @returns {function(): void} unsubscribe
     */
    window.gemWatchCampaignPreviewToolbarButton = function gemWatchCampaignPreviewToolbarButton(
      buttonId,
      injectFn
    ) {
      if (!buttonId || typeof injectFn !== "function") return function () {};

      function tryInject() {
        const existing = document.getElementById(buttonId);
        if (existing && existing.isConnected) return;
        if (!document.querySelector(GEM_PREVIEW_TOOLBAR_ANCHOR_SEL)) return;
        if (!document.querySelector(GEM_PREVIEW_TOOLBAR_GROUP_SEL)) return;
        injectFn();
      }

      tryInject();

      if (typeof window.gemDomWatchSubscribe === "function") {
        return window.gemDomWatchSubscribe(tryInject);
      }
      if (typeof window.gemDomWatchWaitFor === "function") {
        return window.gemDomWatchWaitFor(GEM_PREVIEW_TOOLBAR_GROUP_SEL, tryInject);
      }
      return function () {};
    };
  } catch (_) {}
})();
