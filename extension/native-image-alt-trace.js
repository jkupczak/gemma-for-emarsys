// native-image-alt-trace.js (MAIN world, campaign editor page)
// Trace Emarsys Image Properties ALT commits. Logs use [Gem][NativeImageAlt] and
// respect Gem debug logging (gemSetDebugLogging / localStorage gemDebugLogging).
(function initNativeImageAltTrace() {
  'use strict';

  const LOG_PREFIX = '[Gem][NativeImageAlt]';
  const ALT_INPUT_SELECTOR = 'input.e-input[placeholder="Image alternative text"]';
  const DESKTOP_PREVIEW_IFRAME = 'iframe.e-contentblocks-preview__iframe-desktop';

  function isCampaignEditorTop() {
    try {
      if (window !== window.top) return false;
      return /contentBlocks(?:\/|%2F)campaign/i.test(String(window.location.href || ''));
    } catch (_) {
      return false;
    }
  }

  if (!isCampaignEditorTop()) return;

  if (window.__gemNativeImageAltTraceInstalled) return;
  window.__gemNativeImageAltTraceInstalled = true;

  function debugEnabled() {
    try {
      if (window.GEM_DEBUG) return true;
      if (typeof window.gemIsDebugLoggingEnabled === 'function' && window.gemIsDebugLoggingEnabled()) {
        return true;
      }
    } catch (_) {}
    try {
      return localStorage.getItem('gemDebugLogging') === 'true';
    } catch (_) {
      return false;
    }
  }

  function ts() {
    return new Date().toISOString().slice(11, 23);
  }

  function log(event, detail) {
    if (!debugEnabled()) return;
    if (detail === undefined) {
      console.log(LOG_PREFIX, ts(), event);
      return;
    }
    console.log(LOG_PREFIX, ts(), event, detail);
  }

  function campaignWindows() {
    const wins = [];
    try {
      wins.push(window);
    } catch (_) {}
    try {
      if (window.top && window.top !== window) wins.push(window.top);
    } catch (_) {}
    return wins;
  }

  function probeEditorAccess() {
    const result = { debug: debugEnabled(), dispatchHooked: false, windows: [] };
    campaignWindows().forEach(function (win) {
      const row = {
        hasVce: false,
        hasConnector: false,
        hasRegister: false,
        apiReady: false,
        storeReady: false,
        listenerInstalled: false,
      };
      try {
        row.href = String((win.location && win.location.href) || '').slice(0, 120);
      } catch (_) {
        row.href = '(cross-origin)';
      }
      try {
        row.hasVce = !!win.VCE;
        row.hasConnector = !!(win.VCE && win.VCE.ApiConnector);
        row.hasRegister = typeof (win.VCE && win.VCE.ApiConnector && win.VCE.ApiConnector.register) === 'function';
        row.listenerInstalled = !!win.__gemNativeImageAltConnectorListener;
        const api = win.__gemNativeImageAltApi;
        if (api) {
          row.apiReady = true;
          row.apiKeys = Object.keys(api).slice(0, 12);
          row.storeReady = !!(api._store && typeof api._store.dispatch === 'function');
        }
      } catch (e) {
        row.error = e && e.message ? e.message : String(e);
      }
      result.windows.push(row);
    });
    const store = editorStore();
    result.dispatchHooked = !!(store && store.__gemNativeImageAltDispatchHooked);
    return result;
  }

  function ensureApiConnectorListener() {
    campaignWindows().forEach(function (win) {
      try {
        const connector = win.VCE && win.VCE.ApiConnector;
        if (!connector || typeof connector.register !== 'function') return;
        if (win.__gemNativeImageAltConnectorListener) return;
        win.__gemNativeImageAltConnectorListener = true;
        connector.register(function (api) {
          win.__gemNativeImageAltApi = api;
          log('ApiConnector callback', {
            storeReady: !!(api && api._store && typeof api._store.dispatch === 'function'),
          });
          hookStoreDispatch();
        });
      } catch (_) {}
    });
  }

  function editorStore() {
    // One registration only: each register() call would leave another callback behind.
    ensureApiConnectorListener();
    const api = window.__gemNativeImageAltApi;
    return api && api._store && typeof api._store.dispatch === 'function' ? api._store : null;
  }

  function readStoreState(store) {
    let state = null;
    const sub = store.subscribe(function (next) {
      state = next;
    });
    if (sub && typeof sub.unsubscribe === 'function') sub.unsubscribe();
    return state;
  }

  function collectImageAltFields(state) {
    const core = state && state.core;
    const locale = core && core.selectedLocale;
    const blocks =
      core && core.campaign && locale && core.campaign.contents && core.campaign.contents[locale]
        ? core.campaign.contents[locale].blocks
        : null;
    if (!Array.isArray(blocks)) return { locale: locale || null, altFields: [] };

    const altFields = [];
    blocks.forEach(function (block) {
      if (!block || typeof block !== 'object' || !block.content) return;
      Object.keys(block.content).forEach(function (eEditable) {
        const field = block.content[eEditable];
        const alt =
          field && field.attributes && field.attributes.alt != null
            ? String(field.attributes.alt)
            : null;
        if (alt == null && !(field && field.attributes)) return;
        altFields.push({
          blockId: block._id != null ? String(block._id) : null,
          eEditable: eEditable,
          altLen: alt != null ? alt.length : 0,
          altPreview: alt != null ? alt.slice(0, 100) : null,
        });
      });
    });
    return { locale: locale || null, altFields: altFields };
  }

  function sampleStore(label) {
    const store = editorStore();
    if (!store) {
      log('store sample (no store)', { label: label || null });
      return null;
    }
    const summary = collectImageAltFields(readStoreState(store));
    log('store sample', { label: label || null, summary: summary });
    return summary;
  }

  function diffAltSamples(before, after) {
    if (!before || !after || !before.altFields || !after.altFields) return null;
    const key = function (row) {
      return String(row.blockId || '') + ':' + String(row.eEditable || '');
    };
    const beforeMap = {};
    before.altFields.forEach(function (row) {
      beforeMap[key(row)] = row.altPreview;
    });
    const changes = [];
    after.altFields.forEach(function (row) {
      const k = key(row);
      const prev = beforeMap[k];
      const next = row.altPreview;
      if (prev !== next) {
        changes.push({
          blockId: row.blockId,
          eEditable: row.eEditable,
          before: prev,
          after: next,
        });
      }
    });
    return changes.length ? changes : null;
  }

  let lastStoreSample = null;
  function sampleAndDiff(label) {
    const store = editorStore();
    if (!store) {
      log('store sample skipped (no store)', { label: label });
      return;
    }
    const summary = collectImageAltFields(readStoreState(store));
    const changes = diffAltSamples(lastStoreSample, summary);
    log('store sample', { label: label, summary: summary, altChanges: changes });
    lastStoreSample = summary;
  }

  function summarizeDispatchAction(action) {
    if (!action || typeof action !== 'object') return action;
    const out = { type: action.type || null };
    try {
      const updateInfo = action.payload && action.payload.updateInfo;
      if (Array.isArray(updateInfo) && updateInfo.length) {
        out.updateInfo = updateInfo.map(function (row) {
          const change = row && row.change;
          const next = change && change.newContent;
          const preview =
            next != null && typeof next === 'object'
              ? JSON.stringify(next).slice(0, 160)
              : next != null
                ? String(next).slice(0, 160)
                : null;
          return {
            blockId: row && row.blockId != null ? String(row.blockId) : null,
            contentPath: change && change.contentPath != null ? String(change.contentPath) : null,
            newContentPreview: preview,
          };
        });
        return out;
      }

      const camp = action.payload && action.payload.campaign;
      if (!camp || !camp.contents) return out;
      const locales = Object.keys(camp.contents);
      out.locales = locales;
      out.altTouches = [];
      locales.forEach(function (loc) {
        const entry = camp.contents[loc];
        const blocks = entry && Array.isArray(entry.blocks) ? entry.blocks : [];
        blocks.forEach(function (block) {
          if (!block || !block.content) return;
          Object.keys(block.content).forEach(function (eEditable) {
            const field = block.content[eEditable];
            if (field && field.attributes && field.attributes.alt != null) {
              const alt = String(field.attributes.alt);
              out.altTouches.push({
                locale: loc,
                blockId: block._id != null ? String(block._id) : null,
                eEditable: eEditable,
                altLen: alt.length,
                altPreview: alt.slice(0, 100),
              });
            }
          });
        });
      });
      if (!out.altTouches.length) delete out.altTouches;
    } catch (e) {
      out.parseError = e && e.message ? e.message : String(e);
    }
    return out;
  }

  function hookStoreDispatch() {
    const store = editorStore();
    if (!store) return false;
    if (store.__gemNativeImageAltDispatchHooked) return true;
    store.__gemNativeImageAltDispatchHooked = true;

    const rawDispatch = store.dispatch.bind(store);
    store.dispatch = function (action) {
      if (debugEnabled()) {
        log('store.dispatch', summarizeDispatchAction(action));
      }
      const result = rawDispatch(action);
      if (debugEnabled()) {
        setTimeout(function () {
          sampleAndDiff('after dispatch');
        }, 0);
      }
      return result;
    };

    log('dispatch hook installed');
    lastStoreSample = collectImageAltFields(readStoreState(store));
    return true;
  }

  let dispatchRetryTimer = null;

  function isImagePropertiesDialog(node) {
    if (!node || !node.closest) return false;
    const dialog = node.closest('.e-dialog__container');
    if (!dialog) return false;
    const titleEl = dialog.querySelector('.e-dialog__title, h2, .dialog-title');
    const title = String((titleEl && titleEl.textContent) || '').trim().toLowerCase();
    return title.indexOf('image properties') !== -1;
  }

  function hookAltFieldEvents() {
    document.addEventListener(
      'input',
      function (event) {
        const el = event.target;
        if (!el || !el.matches || !el.matches(ALT_INPUT_SELECTOR)) return;
        if (!isImagePropertiesDialog(el)) return;
        log('alt field input', {
          len: String(el.value || '').length,
          preview: String(el.value || '').slice(0, 120),
        });
      },
      true
    );

    document.addEventListener(
      'change',
      function (event) {
        const el = event.target;
        if (!el || !el.matches || !el.matches(ALT_INPUT_SELECTOR)) return;
        if (!isImagePropertiesDialog(el)) return;
        log('alt field change', { len: String(el.value || '').length });
      },
      true
    );

    document.addEventListener(
      'blur',
      function (event) {
        const el = event.target;
        if (!el || !el.matches || !el.matches(ALT_INPUT_SELECTOR)) return;
        if (!isImagePropertiesDialog(el)) return;
        log('alt field blur', { len: String(el.value || '').length });
        sampleAndDiff('after alt blur');
      },
      true
    );

    document.addEventListener(
      'focus',
      function (event) {
        const el = event.target;
        if (!el || !el.matches || !el.matches(ALT_INPUT_SELECTOR)) return;
        if (!isImagePropertiesDialog(el)) return;
        log('alt field focus');
        sampleAndDiff('alt field focus');
      },
      true
    );
  }

  function hookDialogButtons() {
    document.addEventListener(
      'click',
      function (event) {
        const btn =
          event.target &&
          event.target.closest &&
          event.target.closest('button.ok-btn, button.apply, .e-btn.apply, button.cancel-btn');
        if (!btn || !isImagePropertiesDialog(btn)) return;

        const isOk =
          btn.classList.contains('ok-btn') ||
          btn.classList.contains('apply') ||
          (btn.className && String(btn.className).indexOf('apply') !== -1);

        log(isOk ? 'dialog OK/apply click' : 'dialog cancel click', {
          className: btn.className || null,
        });

        if (isOk) {
          sampleAndDiff('OK click (sync)');
          setTimeout(function () {
            sampleAndDiff('OK click +50ms');
          }, 50);
          setTimeout(function () {
            sampleAndDiff('OK click +300ms');
          }, 300);
        }
      },
      true
    );
  }

  function hookVceHostEvents() {
    const types = ['change', 'continuousChange', 'update', 'input'];
    types.forEach(function (type) {
      document.addEventListener(
        type,
        function (event) {
          if (!debugEnabled()) return;
          const host = event.target;
          if (!host || !host.tagName) return;
          const tag = String(host.tagName).toLowerCase();
          if (
            tag.indexOf('vce-') !== 0 &&
            tag !== 'cb-content-renderer' &&
            tag !== 'cb-desktop-preview'
          ) {
            return;
          }
          const detail = event.detail;
          if (!detail) return;
          const alt =
            (detail.attributes && detail.attributes.alt) ||
            detail.alt ||
            (detail.fieldType === 'image' ? detail.value : null);
          if (alt == null && detail.fieldType !== 'image') return;
          log('host event ' + type, {
            tag: tag,
            fieldType: detail.fieldType || null,
            eEditable: detail.eEditable || null,
            blockId: detail.blockId || null,
            altLen: alt != null ? String(alt).length : null,
          });
        },
        true
      );
    });
  }

  function observeContainers(root) {
    const doc = root || document;
    let containers = [];
    try {
      containers = Array.from(doc.querySelectorAll('vce-iframes-container'));
    } catch (_) {}

    containers.forEach(function (container) {
      if (container.__gemNativeImageAltContainerObs) return;
      container.__gemNativeImageAltContainerObs = true;

      let prevContent = '';
      try {
        prevContent = container.getAttribute('content') || '';
      } catch (_) {}

      try {
        new MutationObserver(function () {
          if (!debugEnabled()) return;
          let next = '';
          try {
            next = container.getAttribute('content') || '';
          } catch (_) {}
          if (next === prevContent) return;
          log('vce-iframes-container content attribute', {
            beforeLen: prevContent.length,
            afterLen: next.length,
          });
          prevContent = next;
        }).observe(container, { attributes: true, attributeFilter: ['content'] });
      } catch (_) {}
    });

    return containers.length;
  }

  function hookPreviewIframe() {
    const iframe = document.querySelector(DESKTOP_PREVIEW_IFRAME);
    if (!iframe || iframe.__gemNativeImageAltIframeHooked) return;
    iframe.__gemNativeImageAltIframeHooked = true;

    iframe.addEventListener('load', function () {
      log('desktop preview iframe load event');
    });

    try {
      new MutationObserver(function (mutations) {
        if (!debugEnabled()) return;
        mutations.forEach(function (m) {
          if (m.type === 'attributes' && m.attributeName === 'src') {
            log('desktop preview iframe src changed', { src: iframe.getAttribute('src') });
          }
        });
      }).observe(iframe, { attributes: true, attributeFilter: ['src'] });
    } catch (_) {}

    log('desktop preview iframe hooks attached');
  }

  function hookSaveButton() {
    const btn = document.querySelector('cb-draft-save-button button.e-btn');
    if (!btn || btn.__gemNativeImageAltSaveObs) return;
    btn.__gemNativeImageAltSaveObs = true;

    function logSaveState(label) {
      if (!debugEnabled()) return;
      log('save button state', {
        label: label,
        disabled: !!btn.disabled,
        hasDisabledAttr: btn.hasAttribute('disabled'),
        classDisabled: btn.classList.contains('e-btn-disabled'),
      });
    }

    try {
      new MutationObserver(function () {
        logSaveState('mutation');
      }).observe(btn, { attributes: true, attributeFilter: ['disabled', 'class'] });
    } catch (_) {}

    logSaveState('initial');
  }

  function scanDom() {
    const count = observeContainers(document);
    if (count) log('container observers attached', { count: count });
    hookPreviewIframe();
    hookSaveButton();
  }

  function startDispatchHookRetries() {
    ensureApiConnectorListener();
    if (hookStoreDispatch()) return;
    if (dispatchRetryTimer) return;

    let attempts = 0;
    dispatchRetryTimer = setInterval(function () {
      attempts += 1;
      ensureApiConnectorListener();
      if (hookStoreDispatch()) {
        log('dispatch hook installed', { attempts: attempts });
        clearInterval(dispatchRetryTimer);
        dispatchRetryTimer = null;
        return;
      }
      if (attempts === 1 || attempts % 10 === 0) {
        log('dispatch hook pending — waiting for VCE editor store', probeEditorAccess());
      }
    }, 500);
  }

  let booted = false;

  // Nothing is hooked or observed until debug logging is turned on.
  function boot() {
    if (booted) return;
    booted = true;
    hookAltFieldEvents();
    hookDialogButtons();
    hookVceHostEvents();
    scanDom();
    startDispatchHookRetries();

    try {
      new MutationObserver(function (mutations) {
        let scan = false;
        let vceHint = false;
        for (let i = 0; i < mutations.length; i += 1) {
          const m = mutations[i];
          if (m.type !== 'childList') continue;
          const nodes = m.addedNodes || [];
          for (let j = 0; j < nodes.length; j += 1) {
            const n = nodes[j];
            if (!n || n.nodeType !== Node.ELEMENT_NODE) continue;
            const tag = String(n.tagName || '').toLowerCase();
            if (
              tag === 'vce-iframes-container' ||
              tag === 'vce-preview' ||
              tag === 'cb-content-renderer' ||
              tag === 'cb-draft-save-button' ||
              tag === 'iframe' ||
              (n.querySelector &&
                (n.querySelector('vce-iframes-container') ||
                  n.querySelector(DESKTOP_PREVIEW_IFRAME) ||
                  n.querySelector(ALT_INPUT_SELECTOR)))
            ) {
              scan = true;
            }
            if (tag.indexOf('vce-') === 0 || tag.indexOf('cb-') === 0) vceHint = true;
            if (scan) break;
          }
          if (scan) break;
        }
        if (scan) scanDom();
        if (vceHint) {
          ensureApiConnectorListener();
          hookStoreDispatch();
        }
      }).observe(document.documentElement || document.body, { childList: true, subtree: true });
    } catch (_) {}

    log('trace booted on campaign top frame — filter console: NativeImageAlt');
    if (!hookStoreDispatch()) {
      log('initial editor probe', probeEditorAccess());
    }
  }

  window.gemNativeImageAltTraceSnapshot = function gemNativeImageAltTraceSnapshot(label) {
    return sampleStore(label || 'manual');
  };

  window.gemNativeImageAltTraceStatus = function gemNativeImageAltTraceStatus() {
    const status = probeEditorAccess();
    log('status', status);
    return status;
  };

  function bootIfDebugging() {
    if (debugEnabled()) boot();
  }

  window.addEventListener('gem:debug-logging:state', function (event) {
    // Let the logging gate update its own flag first.
    if (event && event.detail && event.detail.enabled) setTimeout(bootIfDebugging, 0);
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootIfDebugging, { once: true });
  } else {
    bootIfDebugging();
  }
})();
