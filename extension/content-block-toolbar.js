console.log("[Gem] content-block-toolbar.js loaded");

// Content Block Toolbar management - CSS-only approach
function initializeContentBlockToolbar() {
  console.log("[Gem] Initializing content block toolbar management");

  refreshGemSwapKeywordsCache();

  // Apply initial settings as CSS classes on body
  applyToolbarSettingsAsClasses();

  // Watch for setting changes
  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace !== "sync") return;

    // Check if chrome APIs are still available (extension context not invalidated)
    if (!chrome || !chrome.storage || !chrome.storage.sync) {
      console.warn("[Gem] Chrome storage API not available - extension context may be invalidated");
      return;
    }

    if (gemStorageChangeTouchesSnippets(changes)) {
      invalidateGemSwapKeywordsCache();
      refreshGemSwapKeywordsCache(() => gemInjectToolbarButtonsIfPresent());
    }

    // Check if any toolbar settings changed
    const toolbarSettings = [
      'manageOptionalContent',
      'predictRecommendationSettings',
      'productFinder',
      'productSource',
      'saveToReuse',
      'resetBlock',
      'convertEslToTokens',
      'swapKeywords',
      'contentComposer'
    ];

    const hasToolbarChange = toolbarSettings.some(setting =>
      changes.hasOwnProperty(setting)
    );

    if (hasToolbarChange) {
      console.log("[Gem] Toolbar settings changed, reapplying CSS classes");
      applyToolbarSettingsAsClasses();
    }
  });

  // Inject extra toolbar actions when the toolbar appears
  setupToolbarInjectionObserver();
  setupBlockCopyMenu();

  // Handle double-clicks on editable images in preview iframe
  setupEditableImageDoubleClickHandler();

  // Handle double-clicks on ESL tokens in desktop preview iframe
  setupEslTokenDoubleClickHandler();

  // Handle double-clicks on personalization tokens in desktop preview iframe
  setupPersonalizationTokenDoubleClickHandler();

  // Handle Enter key presses in Image Properties dialog
  setupImagePropertiesEnterKeyHandler();

  // Handle CMD+D / CTRL+D shortcut for toggling desktop/mobile tabs
  setupImagePropertiesTabToggleShortcut();

  setupResetBlockConfirm();
}

function setupResetBlockConfirm() {
  if (document.documentElement.dataset.gemResetBlockConfirmInstalled) return;
  document.documentElement.dataset.gemResetBlockConfirmInstalled = "1";

  document.addEventListener(
    "click",
    (e) => {
      const btn = e.target.closest?.('e-tooltip[e-button-id="clear-block"] .e-btn, e-tooltip[e-button-id="clear-block"] button');
      if (!btn) return;
      if (
        !confirm(
          "Reset this block to its default content? This cannot be undone."
        )
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true
  );
}

function applyToolbarSettingsAsClasses() {
  chrome.storage.sync.get({
    manageOptionalContent: "hide-if-disabled",
    predictRecommendationSettings: "hide-if-disabled",
    productFinder: "always-show",
    productSource: "hide-if-disabled",
    saveToReuse: "always-show",
    resetBlock: "always-show",
    convertEslToTokens: "always-show",
    swapKeywords: "always-show",
    contentComposer: "always-hide"
  }, (settings) => {
    console.log("[Gem] Applying toolbar settings as CSS classes:", settings);

    // Remove all existing toolbar classes
    document.body.classList.forEach(className => {
      if (className.startsWith('gem-toolbar-')) {
        document.body.classList.remove(className);
      }
    });

    // Add classes based on settings
    Object.entries(settings).forEach(([setting, value]) => {
      document.body.classList.add(`gem-toolbar-${setting}-${value}`);
    });
  });
}

// ------------------------------------------------------------
// Convert ESL → Tokens toolbar button
// ------------------------------------------------------------

const GEM_TOOLBAR_SELECTOR = '.toolbar.e-contentblocks-toolbar';
const GEM_TOOLBAR_ACTIONS_SELECTOR = '.toolbar.e-contentblocks-toolbar .e-contentblocks-toolbar__actions';
const GEM_TOOLBAR_ICONS_CLASS = 'gem-contentblocks-toolbar__icons';
const GEM_REORDER_BTN_SELECTOR = '[e-button-id="reorder-block"] > .e-btn';
const GEM_TARGET_IFRAME_SELECTOR = 'iframe.e-contentblocks-preview__iframe';

const GEM_CONVERT_BTN_ID = 'gem-convert-esl-to-tokens';
const GEM_CONVERT_BTN_CLASS = 'gemConvertESLToTokens';

// Text Swap toolbar button
const GEM_TEXT_SWAP_BTN_ID = 'gem-swap-keywords';
const GEM_TEXT_SWAP_BTN_CLASS = 'gemSwapKeywords';
// Swap configuration is stored on snippets themselves
const GEM_SNIPPETS_STORAGE_KEY = 'gemSnippets';

function gemNormalizeSwapMode(mode) { return mode === 'plain' ? 'plain' : 'token'; }
function gemNormalizeSwapInitiateFrom(v) { return (v === 'panel' || v === 'toolbar') ? v : 'anywhere'; }
function gemNormalizeSwapKeywordsFromSnippet(snippet) {
  if (!snippet) return [];
  if (Array.isArray(snippet.swapKeywords)) {
    const cleaned = snippet.swapKeywords
      .map((k) => ({
        keyword: (k && typeof k.keyword === 'string') ? k.keyword.trim() : '',
        mode: gemNormalizeSwapMode(k && k.mode),
        matchRule: (k && k.matchRule === 'whole') ? 'whole' : 'partial',
        initiateFrom: gemNormalizeSwapInitiateFrom(k && k.initiateFrom),
        locations: window.gemSwapLocations.normalize(k && k.locations)
      }))
      .filter((k) => !!k.keyword);
    const seen = new Set();
    const out = [];
    cleaned.forEach((k) => {
      if (seen.has(k.keyword)) return;
      seen.add(k.keyword);
      out.push(k);
    });
    return out;
  }
  const legacyKeyword = (snippet.swapKeyword && typeof snippet.swapKeyword === 'string') ? snippet.swapKeyword.trim() : '';
  if (!legacyKeyword) return [];
  return [{ keyword: legacyKeyword, mode: gemNormalizeSwapMode(snippet.swapMode), initiateFrom: 'anywhere' }];
}

const GEM_ESL_TOKEN_NAME = 'ESL snippet';
// Match ESL variable-ish strings like {{ something }} but avoid curly-quote noise.
const GEM_ESL_REGEX = /\{\{[^”“‘’}]+\}\}/g;
const GEM_ESL_RDS_PREFIX_REGEX = /^\{\{\s*rds\./;
const GEM_ESL_RDS_NAME_REGEX = /\]\.[^\s\|]+/;
const GEM_ESL_CONTACT_NAME_REGEX = /contact\.\d+/;
// Note: GEM_SNIPPETS_STORAGE_KEY is shared between features

let gemToolbarTeardown = null;

/** @type {{ ready: boolean, hasAny: boolean, refreshPromise: Promise<boolean> | null }} */
const gemSwapKeywordsCache = {
  ready: false,
  hasAny: false,
  refreshPromise: null,
};

function gemComputeHasAnySwapKeyword(snippets) {
  const list = Array.isArray(snippets) ? snippets : [];
  return list.some((s) => gemNormalizeSwapKeywordsFromSnippet(s).length > 0);
}

function gemStorageChangeTouchesSnippets(changes) {
  if (!changes || typeof changes !== 'object') return false;
  return Object.keys(changes).some(
    (k) => k === GEM_SNIPPETS_STORAGE_KEY || k === 'sm' || k === 's_meta' || /^s\d+$/.test(k)
  );
}

function refreshGemSwapKeywordsCache(done) {
  const finish = (hasAny) => {
    gemSwapKeywordsCache.ready = true;
    gemSwapKeywordsCache.hasAny = !!hasAny;
    gemSwapKeywordsCache.refreshPromise = null;
    if (typeof done === 'function') done(gemSwapKeywordsCache.hasAny);
    return gemSwapKeywordsCache.hasAny;
  };

  if (typeof done === 'function') {
    getSavedSnippets((snippets) => finish(gemComputeHasAnySwapKeyword(snippets)));
    return;
  }

  if (gemSwapKeywordsCache.refreshPromise) return gemSwapKeywordsCache.refreshPromise;

  gemSwapKeywordsCache.refreshPromise = new Promise((resolve) => {
    getSavedSnippets((snippets) => resolve(finish(gemComputeHasAnySwapKeyword(snippets))));
  });
  return gemSwapKeywordsCache.refreshPromise;
}

function invalidateGemSwapKeywordsCache() {
  gemSwapKeywordsCache.ready = false;
  gemSwapKeywordsCache.refreshPromise = null;
}

function gemInjectToolbarButtonsIfPresent() {
  const toolbar = document.querySelector(GEM_TOOLBAR_SELECTOR);
  if (!toolbar) return;
  const convertResult = injectConvertButtonIntoToolbar(toolbar);
  const swapResult = injectTextSwapButtonIntoToolbar(toolbar);
  const copyResult = injectCopyBlocksButtonIntoToolbar(toolbar);
  gemLogToolbarInjection(toolbar, 'convert', convertResult);
  gemLogToolbarInjection(toolbar, 'swap', swapResult);
  gemLogToolbarInjection(toolbar, 'copy', copyResult);
}

function gemMutationsMayAffectBlockToolbar(mutations) {
  if (!Array.isArray(mutations) || !mutations.length) return false;
  for (const m of mutations) {
    const target = m.target;
    if (target && target.nodeType === 1 && target.closest && target.closest(GEM_TOOLBAR_SELECTOR)) {
      return true;
    }
    if (m.type !== 'childList') continue;
    for (const n of m.addedNodes) {
      if (!n || n.nodeType !== 1) continue;
      if (n.matches && (n.matches(GEM_TOOLBAR_SELECTOR) || n.matches('.e-contentblocks-toolbar__actions'))) {
        return true;
      }
      if (n.querySelector && n.querySelector(GEM_TOOLBAR_SELECTOR)) return true;
    }
  }
  return false;
}

// ------------------------------------------------------------
// Debug logging for toolbar icon injection
// ------------------------------------------------------------
const GEM_TOOLBAR_INJECTION_DEBUG = true;
const _gemToolbarInjectionDebugState = new WeakMap();

function gemGetToolbarDebugState(toolbarEl) {
  let state = _gemToolbarInjectionDebugState.get(toolbarEl);
  if (!state) {
    state = { convert: null, swap: null };
    _gemToolbarInjectionDebugState.set(toolbarEl, state);
  }
  return state;
}

function gemLogToolbarInjection(toolbarEl, which, result) {
  if (!GEM_TOOLBAR_INJECTION_DEBUG) return;
  if (!toolbarEl) return;

  const safeResult = (result && typeof result === 'object') ? result : { status: 'skipped', reason: 'no-result' };
  const state = gemGetToolbarDebugState(toolbarEl);
  const sig = `${safeResult.status}|${safeResult.reason || ''}|${safeResult.blockId || ''}|${safeResult.blockPosition || ''}|${safeResult.blockTemplateName || ''}`;
  if (state[which] === sig) return;
  state[which] = sig;

  const label = which === 'convert' ? 'Convert ESL → Tokens' : which === 'copy' ? 'Copy blocks' : 'Swap Keywords';
  const ctx = {
    status: safeResult.status,
    reason: safeResult.reason || '',
    blockId: safeResult.blockId || '',
    blockPosition: safeResult.blockPosition || '',
    blockTemplateName: safeResult.blockTemplateName || ''
  };

  if (safeResult.status === 'added') {
    console.log(`[Gem][Toolbar] ${label}: ADDED`, ctx);
  } else {
    console.log(`[Gem][Toolbar] ${label}: SKIPPED`, ctx);
  }
}

function setupToolbarInjectionObserver() {
  if (gemToolbarTeardown) return;

  let syncObserver = null;

  const onMutations = (mutations) => {
    if (!gemMutationsMayAffectBlockToolbar(mutations)) return;
    gemInjectToolbarButtonsIfPresent();
  };

  const root = document.documentElement || document.body;
  if (root && typeof MutationObserver !== 'undefined') {
    syncObserver = new MutationObserver(onMutations);
    syncObserver.observe(root, { childList: true, subtree: true });
  }

  // Fallback: batched updates (e.g. attribute-only block id changes) without delaying first insert.
  const domWatchUnsub =
    typeof window.gemDomWatchSubscribe === 'function'
      ? window.gemDomWatchSubscribe(function () {
          if (document.querySelector(GEM_TOOLBAR_SELECTOR)) gemInjectToolbarButtonsIfPresent();
        })
      : null;

  gemToolbarTeardown = function gemToolbarTeardown() {
    if (syncObserver) syncObserver.disconnect();
    syncObserver = null;
    if (typeof domWatchUnsub === 'function') domWatchUnsub();
    gemToolbarTeardown = null;
  };

  gemInjectToolbarButtonsIfPresent();
}

function ensureGemToolbarIcons(toolbarEl) {
  if (!toolbarEl) return null;
  let strip = toolbarEl.querySelector(':scope > .' + GEM_TOOLBAR_ICONS_CLASS);
  if (strip) return strip;
  const title = toolbarEl.querySelector(':scope > .e-contentblocks-toolbar__title');
  const actions = toolbarEl.querySelector(':scope > .e-contentblocks-toolbar__actions');
  strip = document.createElement('div');
  strip.className = GEM_TOOLBAR_ICONS_CLASS;
  if (title) title.insertAdjacentElement('afterend', strip);
  else if (actions) toolbarEl.insertBefore(strip, actions);
  else toolbarEl.appendChild(strip);
  return strip;
}

function placeGemToolbarIcon(toolbarEl, tooltip) {
  const strip = ensureGemToolbarIcons(toolbarEl);
  if (!strip || !tooltip) return;
  const order = [GEM_CONVERT_BTN_ID, GEM_TEXT_SWAP_BTN_ID, GEM_COPY_BLOCKS_BTN_ID];
  const rank = order.indexOf(tooltip.getAttribute('e-button-id') || '');
  const others = Array.from(strip.children).filter((child) => child !== tooltip);
  let before = null;
  others.forEach((child) => {
    if (before) return;
    const childRank = order.indexOf(child.getAttribute('e-button-id') || '');
    if (childRank > rank) before = child;
  });
  if (before) {
    if (tooltip.nextElementSibling !== before) strip.insertBefore(tooltip, before);
    return;
  }
  if (tooltip.parentElement !== strip || strip.lastElementChild !== tooltip) strip.appendChild(tooltip);
}

function injectConvertButtonIntoToolbar(toolbarEl) {
  const actions = toolbarEl.querySelector(GEM_TOOLBAR_ACTIONS_SELECTOR);
  if (!actions) return { status: 'skipped', reason: 'no-actions-container' };

  const reorderBtn = toolbarEl.querySelector(GEM_REORDER_BTN_SELECTOR);
  if (!reorderBtn) return { status: 'skipped', reason: 'no-reorder-button' };

  const eBlockId = reorderBtn.getAttribute('e-block-id') || '';
  const blockTemplateName = reorderBtn.getAttribute('blocktemplatename') || '';
  const blockPosition = reorderBtn.getAttribute('blockposition') || '';

  // Avoid duplicates per toolbar instance
  const existingBtn = toolbarEl.querySelector(`[block-toolbar-button="${GEM_CONVERT_BTN_ID}"]`);
  if (existingBtn) {
    if (eBlockId) existingBtn.setAttribute('e-block-id', eBlockId);
    else existingBtn.removeAttribute('e-block-id');
    if (blockTemplateName) existingBtn.setAttribute('blocktemplatename', blockTemplateName);
    else existingBtn.removeAttribute('blocktemplatename');
    if (blockPosition) existingBtn.setAttribute('blockposition', blockPosition);
    else existingBtn.removeAttribute('blockposition');
    const existingTip = existingBtn.closest && existingBtn.closest('e-tooltip');
    if (existingTip) placeGemToolbarIcon(toolbarEl, existingTip);
    return {
      status: 'skipped',
      reason: 'already-present',
      blockId: eBlockId,
      blockTemplateName,
      blockPosition
    };
  }

  // Only show this action if the target block contains contenteditable areas.
  // The toolbar is per-block and appears/disappears on hover, so we can gate injection here.
  if (eBlockId && !blockHasEditableInPreviewIframe(eBlockId)) {
    return {
      status: 'skipped',
      reason: 'no-editable-in-preview-iframe',
      blockId: eBlockId,
      blockTemplateName,
      blockPosition
    };
  }

  const tooltip = document.createElement('e-tooltip');
  tooltip.setAttribute('content', 'Convert ESL to Tokens');
  tooltip.setAttribute('e-button-id', GEM_CONVERT_BTN_ID);
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('aria-description', 'Convert ESL to Tokens');

  // Inner button (matches Emarsys structure closely)
  const btn = document.createElement('div');
  btn.className = `e-btn e-btn-onlyicon e-btn-on_overlay e-svgclickfix ${GEM_CONVERT_BTN_CLASS}`;
  btn.setAttribute('block-toolbar-button', GEM_CONVERT_BTN_ID);
  if (eBlockId) btn.setAttribute('e-block-id', eBlockId);
  if (blockTemplateName) btn.setAttribute('blocktemplatename', blockTemplateName);
  if (blockPosition) btn.setAttribute('blockposition', blockPosition);

  btn.innerHTML = `
    <gem-e-icon icon="style">
      <div aria-hidden="true" class="e-icon-wrapper">
        <div class="gem-e-icon">&#xF199;</div>
      </div>
    </gem-e-icon>
  `.trim();

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const id = btn.getAttribute('e-block-id');
    if (!id) return;
    convertEslToTokensForBlock(id);
  });

  tooltip.appendChild(btn);
  placeGemToolbarIcon(toolbarEl, tooltip);

  const inserted = !!toolbarEl.querySelector(`[block-toolbar-button="${GEM_CONVERT_BTN_ID}"]`);
  return {
    status: inserted ? 'added' : 'skipped',
    reason: inserted ? '' : 'insert-failed',
    blockId: eBlockId,
    blockTemplateName,
    blockPosition
  };
}

function injectTextSwapButtonIntoToolbar(toolbarEl) {
  // Assign a short stable ID to this toolbar element so we can track it across calls.
  if (!toolbarEl._gemDbgId) toolbarEl._gemDbgId = Math.random().toString(36).slice(2, 7);
  const tid = toolbarEl._gemDbgId;

  const actions = toolbarEl.querySelector(GEM_TOOLBAR_ACTIONS_SELECTOR);
  if (!actions) {
    console.debug(`[Gem][SwapDebug] toolbar#${tid}: ✗ no actions container (selector: ${GEM_TOOLBAR_ACTIONS_SELECTOR})`);
    return { status: 'skipped', reason: 'no-actions-container' };
  }

  const reorderBtn = toolbarEl.querySelector(GEM_REORDER_BTN_SELECTOR);
  if (!reorderBtn) {
    console.debug(`[Gem][SwapDebug] toolbar#${tid}: ✗ no reorder button (selector: ${GEM_REORDER_BTN_SELECTOR})`);
    return { status: 'skipped', reason: 'no-reorder-button' };
  }

  const eBlockId = reorderBtn.getAttribute('e-block-id') || '';
  const blockTemplateName = reorderBtn.getAttribute('blocktemplatename') || '';
  const blockPosition = reorderBtn.getAttribute('blockposition') || '';

  console.debug(
    `[Gem][SwapDebug] toolbar#${tid}: inject called — blockId="${eBlockId}", inDoc=${toolbarEl.isConnected}, swapCacheReady=${gemSwapKeywordsCache.ready}, swapCacheHasAny=${gemSwapKeywordsCache.hasAny}`
  );

  // Respect settings: allow user to always hide this icon
  if (document.body.classList.contains('gem-toolbar-swapKeywords-always-hide')) {
    console.debug(`[Gem][SwapDebug] toolbar#${tid}: ✗ skipped — always-hide-setting`);
    return { status: 'skipped', reason: 'always-hide-setting' };
  }

  // Avoid duplicates per toolbar instance
  const existingBtn = toolbarEl.querySelector(`[block-toolbar-button="${GEM_TEXT_SWAP_BTN_ID}"]`);
  if (existingBtn) {
    if (eBlockId) existingBtn.setAttribute('e-block-id', eBlockId);
    else existingBtn.removeAttribute('e-block-id');
    if (blockTemplateName) existingBtn.setAttribute('blocktemplatename', blockTemplateName);
    else existingBtn.removeAttribute('blocktemplatename');
    if (blockPosition) existingBtn.setAttribute('blockposition', blockPosition);
    else existingBtn.removeAttribute('blockposition');
    const existingTip = existingBtn.closest && existingBtn.closest('e-tooltip');
    if (existingTip) placeGemToolbarIcon(toolbarEl, existingTip);
    console.debug(`[Gem][SwapDebug] toolbar#${tid}: already-present, attrs updated`);
    return {
      status: 'skipped',
      reason: 'already-present',
      blockId: eBlockId,
      blockTemplateName,
      blockPosition
    };
  }

  // Only show this action if the target block contains contenteditable areas.
  if (eBlockId && !blockHasEditableInPreviewIframe(eBlockId)) {
    console.debug(`[Gem][SwapDebug] toolbar#${tid}: ✗ skipped — blockHasEditableInPreviewIframe returned false for "${eBlockId}"`);
    return {
      status: 'skipped',
      reason: 'no-editable-in-preview-iframe',
      blockId: eBlockId,
      blockTemplateName,
      blockPosition
    };
  }

  if (!gemSwapKeywordsCache.ready) {
    refreshGemSwapKeywordsCache(() => {
      if (toolbarEl.isConnected) gemInjectToolbarButtonsIfPresent();
    });
    return {
      status: 'skipped',
      reason: 'swap-cache-loading',
      blockId: eBlockId,
      blockTemplateName,
      blockPosition
    };
  }
  if (!gemSwapKeywordsCache.hasAny) {
    console.debug(`[Gem][SwapDebug] toolbar#${tid}: ✗ skipped — no-swap-keywords-configured (global cache)`);
    return {
      status: 'skipped',
      reason: 'no-swap-keywords-configured',
      blockId: eBlockId,
      blockTemplateName,
      blockPosition
    };
  }

  const tooltip = document.createElement('e-tooltip');
  tooltip.setAttribute('content', 'Swap Keywords');
  tooltip.setAttribute('e-button-id', GEM_TEXT_SWAP_BTN_ID);
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('aria-description', 'Swap Keywords');

  const btn = document.createElement('div');
  btn.className = `e-btn e-btn-onlyicon e-btn-on_overlay e-svgclickfix ${GEM_TEXT_SWAP_BTN_CLASS}`;
  btn.setAttribute('block-toolbar-button', GEM_TEXT_SWAP_BTN_ID);
  if (eBlockId) btn.setAttribute('e-block-id', eBlockId);
  if (blockTemplateName) btn.setAttribute('blocktemplatename', blockTemplateName);
  if (blockPosition) btn.setAttribute('blockposition', blockPosition);

  // Icon font glyph (U+F0DE)
  btn.innerHTML = `
    <gem-e-icon icon="style">
      <div aria-hidden="true" class="e-icon-wrapper">
        <div class="gem-e-icon">&#xF0DE;</div>
      </div>
    </gem-e-icon>
  `.trim();

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const id = btn.getAttribute('e-block-id');
    if (!id) return;
    applyTextSwapForBlock(id);
  });

  tooltip.appendChild(btn);

  console.debug(`[Gem][SwapDebug] toolbar#${tid}: ✓ all checks passed — inserting button for blockId="${eBlockId}"`);
  placeGemToolbarIcon(toolbarEl, tooltip);

  const inserted = !!toolbarEl.querySelector(`[block-toolbar-button="${GEM_TEXT_SWAP_BTN_ID}"]`);
  console.debug(`[Gem][SwapDebug] toolbar#${tid}: inserted=${inserted}`);
  return {
    status: inserted ? 'added' : 'skipped',
    reason: inserted ? '' : 'insert-failed',
    blockId: eBlockId,
    blockTemplateName,
    blockPosition
  };
}

const GEM_COPY_BLOCKS_BTN_ID = 'gem-copy-blocks';
const GEM_COPY_BLOCKS_BTN_CLASS = 'gemCopyBlocks';
const GEM_COPY_ICON_GLYPH = '&#xF069;';
const GEM_BLOCK_COPY_STORAGE_KEY = 'gemBlockCopy';
let gemCopyMenu = null;
let gemBlockCopyMode = null;

function gemCopyToast(message, type) {
  if (!message || typeof window.gemShowToast !== 'function') return;
  window.gemShowToast(message, { type: type || 'success', duration: type === 'error' ? 4500 : 2500 });
}

function previewIframeDocuments() {
  const seen = new Set();
  const docs = [];
  const selectors = [
    'iframe.e-contentblocks-preview__iframe-desktop',
    'iframe.e-contentblocks-preview__iframe',
  ];
  selectors.forEach((selector) => {
    document.querySelectorAll(selector).forEach((iframe) => {
      if (seen.has(iframe)) return;
      seen.add(iframe);
      let doc = null;
      try {
        doc = iframe.contentDocument || iframe.contentWindow?.document || null;
      } catch (_) {
        doc = null;
      }
      if (doc && doc.body) docs.push(doc);
    });
  });
  return docs;
}

function outermostPreviewBlocks(doc) {
  return Array.from(doc.querySelectorAll('[e-block][e-block-id]')).filter((el) => {
    const parent = el.parentElement;
    return !(parent && parent.closest && parent.closest('[e-block]'));
  });
}

function ensureBlockCopyMenuStyles() {
  if (document.getElementById('gem-block-copy-menu-style')) return;
  const style = document.createElement('style');
  style.id = 'gem-block-copy-menu-style';
  style.textContent = [
    '.gem-block-copy-menu{position:fixed;z-index:2147483647;min-width:196px;padding:4px;display:flex;flex-direction:column;',
    'border:1px solid var(--token-box-default-border,rgba(0,0,0,.16));border-radius:8px;',
    'background:var(--token-box-default-background,#fff);box-shadow:0 8px 20px rgba(0,0,0,.16);}',
    '.gem-block-copy-menu button{border:0;background:transparent;text-align:left;font:13px/1.3 inherit;',
    'padding:8px 10px;border-radius:6px;cursor:pointer;color:var(--token-font-default,#1f2937);}',
    '.gem-block-copy-menu button:hover{background:var(--token-background-strong,rgba(0,0,0,.06));}',
    '.gem-block-copy-chrome{position:fixed;z-index:2147483002;display:flex;gap:8px;}',
    '.gem-block-copy-chrome .e-btn.e-btn-primary,.gem-block-copy-chrome .e-btn.cancel-btn{font-size:18px;height:48px;min-height:48px;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;}',
    '.gem-block-copy-chrome .e-btn-primary:disabled{opacity:.55;cursor:not-allowed;}',
    '#gem-block-paste-overlay{position:fixed;inset:0;z-index:2147483646;display:flex;flex-direction:column;',
    'align-items:center;justify-content:center;gap:16px;background:rgba(0,0,0,.45);color:#fff;',
    'font:600 16px/1.3 Arial,sans-serif;}',
    '#gem-block-paste-overlay .gem-block-paste-overlay__spinner{width:56px;height:56px;border-radius:50%;',
    'border:5px solid rgba(255,255,255,.45);border-top-color:#fff;animation:gem-block-paste-spin .8s linear infinite;}',
    '@keyframes gem-block-paste-spin{from{transform:rotate(0deg);}to{transform:rotate(360deg);}}',
  ].join('');
  document.documentElement.appendChild(style);
}

function showBlockPasteOverlay(mode) {
  ensureBlockCopyMenuStyles();
  const replacing = mode === 'replace';
  const label = replacing ? 'Replacing the block' : 'Adding the blocks';
  const message = replacing ? 'Replacing the block…' : 'Adding the blocks…';
  let overlay = document.getElementById('gem-block-paste-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'gem-block-paste-overlay';
    document.body.appendChild(overlay);
  }
  overlay.setAttribute('role', 'alertdialog');
  overlay.setAttribute('aria-label', label);
  overlay.innerHTML =
    `<div class="gem-block-paste-overlay__spinner" role="status" aria-label="${label}"></div><p>${message}</p>`;
}

function hideBlockPasteOverlay() {
  const overlay = document.getElementById('gem-block-paste-overlay');
  if (overlay) overlay.remove();
}

function closeGemCopyMenu() {
  if (gemCopyMenu) gemCopyMenu.remove();
  gemCopyMenu = null;
}

function requestCopiedBlocks(blockIds) {
  return new Promise((resolve) => {
    const requestId = 'gem-block-copy-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(result);
    };
    const onMessage = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'gem-block-copy-response' || data.requestId !== requestId) return;
      finish(data);
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => finish({ ok: false, error: 'Copying the blocks timed out.' }), 5000);
    try {
      window.postMessage({
        source: 'gem-block-copy-request',
        requestId,
        blockIds,
      }, '*');
    } catch (err) {
      finish({ ok: false, error: err && err.message ? err.message : 'Could not copy the blocks.' });
    }
  });
}

function requestBlockPasteAt(body, anchorId, placement) {
  return new Promise((resolve) => {
    const requestId = 'gem-block-paste-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(result);
    };
    const onMessage = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'gem-block-paste-response' || data.requestId !== requestId) return;
      finish(data);
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => finish({ ok: false, error: 'Adding the blocks timed out.' }), 30000);
    try {
      window.postMessage({
        source: 'gem-block-paste-request',
        requestId,
        body,
        anchorId,
        placement,
      }, '*');
    } catch (err) {
      finish({ ok: false, error: err && err.message ? err.message : 'Could not add the blocks.' });
    }
  });
}

async function copyTextFromToolbar(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    try {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.left = '-9999px';
      document.body.appendChild(helper);
      helper.select();
      const ok = document.execCommand('copy');
      helper.remove();
      return !!ok;
    } catch (_) {
      return false;
    }
  }
}

function blurActiveEditor(doc) {
  if (!doc) return false;
  let blurred = false;
  let active = null;
  try {
    active = doc.activeElement;
  } catch (_) {
    active = null;
  }
  try {
    const win = doc.defaultView;
    const tm = win && (win.tinymce || win.tinyMCE);
    const editor = tm && tm.activeEditor;
    if (editor) {
      const body = editor.getBody && editor.getBody();
      const focused = typeof editor.hasFocus === 'function'
        ? editor.hasFocus()
        : !!(body && active && (body === active || (body.contains && body.contains(active))));
      if (focused) {
        if (typeof editor.save === 'function') editor.save();
        if (typeof editor.fire === 'function') editor.fire('blur');
        if (body && typeof body.blur === 'function') body.blur();
        blurred = true;
      }
    }
  } catch (_) {}
  try {
    const editable = active && active !== doc.body && active !== doc.documentElement && (
      active.isContentEditable ||
      (active.getAttribute && active.getAttribute('contenteditable') === 'true') ||
      (active.closest && active.closest('[contenteditable="true"]'))
    );
    if (editable && typeof active.blur === 'function') {
      active.blur();
      blurred = true;
    }
  } catch (_) {}
  return blurred;
}

async function flushActiveBlockEditors() {
  const docs = [document];
  previewIframeDocuments().forEach((doc) => docs.push(doc));
  const blurred = docs.some((doc) => blurActiveEditor(doc));
  if (blurred) await new Promise((resolve) => setTimeout(resolve, 180));
}

function readStoredBlockCopy() {
  return new Promise((resolve) => {
    try {
      if (!chrome || !chrome.storage || !chrome.storage.local) {
        resolve(null);
        return;
      }
      chrome.storage.local.get(GEM_BLOCK_COPY_STORAGE_KEY, (result) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        const value = result && result[GEM_BLOCK_COPY_STORAGE_KEY];
        if (!value || value.gemBlockCopy !== 1 || !Array.isArray(value.blocks) || !value.blocks.length) {
          resolve(null);
          return;
        }
        resolve(value);
      });
    } catch (_) {
      resolve(null);
    }
  });
}

function writeStoredBlockCopy(payload) {
  return new Promise((resolve) => {
    try {
      if (!chrome || !chrome.storage || !chrome.storage.local) {
        resolve(false);
        return;
      }
      chrome.storage.local.set({ [GEM_BLOCK_COPY_STORAGE_KEY]: payload }, () => {
        resolve(!(chrome.runtime && chrome.runtime.lastError));
      });
    } catch (_) {
      resolve(false);
    }
  });
}

function requestCurrentTemplateId() {
  return new Promise((resolve) => {
    const requestId = 'gem-template-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(result);
    };
    const onMessage = (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'gem-campaign-template-response' || data.requestId !== requestId) return;
      finish(data);
    };
    window.addEventListener('message', onMessage);
    const timer = setTimeout(() => finish({ ok: false, error: 'Reading the template timed out.' }), 4000);
    try {
      window.postMessage({ source: 'gem-campaign-template-request', requestId }, '*');
    } catch (err) {
      finish({ ok: false, error: err && err.message ? err.message : 'Could not read the template.' });
    }
  });
}

function pasteMenuLabel(count, placement) {
  const noun = count === 1 ? 'Block' : 'Blocks';
  return placement === 'below' ? `Paste ${count} ${noun} Below` : `Paste ${count} ${noun} Above`;
}

function copySelectionLabel(count) {
  const noun = count === 1 ? 'Block' : 'Blocks';
  return `Copy ${count} ${noun}`;
}

function waitForPastedBlocks(blockIds) {
  const wanted = (Array.isArray(blockIds) ? blockIds : []).map((id) => String(id || '').trim()).filter(Boolean);
  const started = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      if (!wanted.length) {
        resolve();
        return;
      }
      const found = previewIframeDocuments().some((doc) => wanted.every((id) => {
        try {
          return !!doc.querySelector(`[e-block][e-block-id="${CSS.escape(id)}"]`);
        } catch (_) {
          return false;
        }
      }));
      if (found || Date.now() - started > 20000) {
        setTimeout(resolve, found ? 200 : 0);
        return;
      }
      setTimeout(tick, 120);
    };
    tick();
  });
}

function scrollToPastedBlocks(blockIds) {
  const wanted = (Array.isArray(blockIds) ? blockIds : []).map((id) => String(id || '').trim()).filter(Boolean);
  if (!wanted.length) return;
  const wantedSet = new Set(wanted);
  const docs = previewIframeDocuments();
  for (let i = 0; i < docs.length; i += 1) {
    const doc = docs[i];
    const blocks = outermostPreviewBlocks(doc).filter((block) => wantedSet.has(String(block.getAttribute('e-block-id') || '').trim()));
    if (!blocks.length) continue;
    const firstId = wanted.find((id) => blocks.some((block) => String(block.getAttribute('e-block-id') || '') === id));
    const target = blocks.find((block) => String(block.getAttribute('e-block-id') || '') === firstId) || blocks[0];
    try {
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch (_) {
      try { target.scrollIntoView(true); } catch (_) {}
    }
    return;
  }
}

async function copyBlocksToClipboard(blockIds) {
  const ids = [];
  const seen = new Set();
  (Array.isArray(blockIds) ? blockIds : []).forEach((id) => {
    const key = String(id || '').trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    ids.push(key);
  });
  if (!ids.length) {
    gemCopyToast('Select a block to copy.', 'error');
    return;
  }
  await flushActiveBlockEditors();
  const result = await requestCopiedBlocks(ids);
  if (!result || !result.ok || typeof result.body !== 'string') {
    gemCopyToast((result && result.error) || 'Could not copy the blocks.', 'error');
    return;
  }
  let payload = null;
  try {
    payload = JSON.parse(result.body);
  } catch (_) {
    payload = null;
  }
  if (payload && typeof payload === 'object') payload.copiedAt = Date.now();
  const stored = payload ? await writeStoredBlockCopy(payload) : false;
  const shareText = payload ? JSON.stringify(payload, null, 2) : result.body;
  const copied = await copyTextFromToolbar(shareText);
  if (!stored && !copied) {
    gemCopyToast('Could not store the copied blocks.', 'error');
    return;
  }
  const count = result.count || ids.length;
  const copiedLabel = count === 1 ? 'Copied 1 block.' : `Copied ${count} blocks.`;
  if (!copied) {
    gemCopyToast(copiedLabel + ' The clipboard could not be updated for sharing.', 'error');
    return;
  }
  gemCopyToast(copiedLabel);
}

async function pasteBlocksFromClipboard(anchorId, placement) {
  exitBlockCopyMode();
  showBlockPasteOverlay(placement === 'replace' ? 'replace' : 'add');
  try {
    const id = String(anchorId || '').trim();
    if (!id) {
      gemCopyToast('Choose a block to paste next to.', 'error');
      return;
    }
    await flushActiveBlockEditors();
    const stored = await readStoredBlockCopy();
    if (!stored) {
      gemCopyToast('There are no copied blocks to paste.', 'error');
      return;
    }
    const template = await requestCurrentTemplateId();
    if (!template || !template.ok || String(stored.templateId || '') !== String(template.templateId || '')) {
      gemCopyToast('These blocks come from an email with a different template.', 'error');
      return;
    }
    const result = await requestBlockPasteAt(JSON.stringify(stored), id, placement);
    if (!result || !result.ok) {
      gemCopyToast((result && result.error) || 'Could not add the blocks.', 'error');
      return;
    }
    const blockIds = Array.isArray(result.blockIds) ? result.blockIds : [];
    await waitForPastedBlocks(blockIds);
    scrollToPastedBlocks(blockIds);
    const count = Number(result.count) || stored.blocks.length || 0;
    hideBlockPasteOverlay();
    if (placement === 'replace') {
      gemCopyToast('Replaced this block with the copied block.');
    } else {
      const where = placement === 'below' ? 'below' : 'above';
      const noun = count === 1 ? 'block' : 'blocks';
      gemCopyToast(`Added ${count} ${noun} ${where} this block.`);
    }
    if (typeof window.gemRefreshBlockTargetingFromLiveStore === 'function') {
      window.gemRefreshBlockTargetingFromLiveStore();
    }
  } finally {
    hideBlockPasteOverlay();
  }
}

function blockCopyModeCss() {
  return [
    '.gem-block-copy-shield{position:fixed;inset:0;z-index:2147483000;background:transparent;}',
    '.gem-block-copy-overlay{position:fixed;z-index:2147483001;box-sizing:border-box;background:rgba(255,255,255,.5);cursor:pointer;}',
    '.gem-block-copy-overlay:not([data-selected="true"]):hover{box-shadow:inset 0 0 0 2px rgba(15,23,42,.4);}',
    '.gem-block-copy-overlay[data-selected="true"]{background:transparent;box-shadow:inset 0 0 0 3px #3d7eff;}',
  ].join('');
}

function visiblePreviewIframe() {
  let best = null;
  let bestArea = 0;
  document.querySelectorAll('iframe.e-contentblocks-preview__iframe, iframe.e-contentblocks-preview__iframe-desktop').forEach((iframe) => {
    const rect = iframe.getBoundingClientRect();
    const area = Math.max(0, rect.width) * Math.max(0, rect.height);
    if (area > bestArea) {
      best = iframe;
      bestArea = area;
    }
  });
  return best;
}

function layoutBlockCopyChrome() {
  const chrome = document.getElementById('gem-block-copy-chrome');
  const iframe = visiblePreviewIframe();
  if (!chrome || !iframe) return;
  const rect = iframe.getBoundingClientRect();
  const width = chrome.offsetWidth;
  const height = chrome.offsetHeight;
  chrome.style.left = Math.max(8, rect.right - width - 16) + 'px';
  chrome.style.top = Math.max(8, rect.bottom - height - 16) + 'px';
}

function layoutBlockCopyOverlays(doc) {
  doc.querySelectorAll('.gem-block-copy-overlay').forEach((overlay) => {
    const block = overlay._gemBlock;
    if (!block || !block.isConnected) {
      overlay.style.display = 'none';
      return;
    }
    const rect = block.getBoundingClientRect();
    overlay.style.display = rect.width < 1 && rect.height < 1 ? 'none' : 'block';
    overlay.style.left = rect.left + 'px';
    overlay.style.top = rect.top + 'px';
    overlay.style.width = Math.max(0, rect.width) + 'px';
    overlay.style.height = Math.max(0, rect.height) + 'px';
  });
}

function paintBlockCopySelection() {
  if (!gemBlockCopyMode) return;
  const selected = gemBlockCopyMode.selected;
  gemBlockCopyMode.docs.forEach((doc) => {
    doc.querySelectorAll('.gem-block-copy-overlay').forEach((overlay) => {
      overlay.dataset.selected = selected.has(overlay.dataset.blockId) ? 'true' : 'false';
    });
  });
  const confirm = document.querySelector('#gem-block-copy-chrome [data-gem-copy-confirm]');
  if (confirm) {
    confirm.disabled = selected.size === 0;
    confirm.textContent = copySelectionLabel(selected.size);
  }
}

function selectedBlockIdsInEmailOrder() {
  const ids = [];
  const seen = new Set();
  const docs = (gemBlockCopyMode && gemBlockCopyMode.docs) || [];
  const doc = docs.find((entry) => outermostPreviewBlocks(entry).length) || docs[0];
  if (!doc) return ids;
  outermostPreviewBlocks(doc).forEach((block) => {
    const id = String(block.getAttribute('e-block-id') || '').trim();
    if (!id || seen.has(id) || !gemBlockCopyMode.selected.has(id)) return;
    seen.add(id);
    ids.push(id);
  });
  return ids;
}

function setBlockToolbarHidden(hidden) {
  document.querySelectorAll('.toolbar.e-contentblocks-toolbar').forEach((el) => {
    if (hidden) {
      if (el.dataset.gemCopyHidden == null) el.dataset.gemCopyHidden = el.style.display || '';
      el.style.display = 'none';
      return;
    }
    if (el.dataset.gemCopyHidden == null) return;
    el.style.display = el.dataset.gemCopyHidden;
    delete el.dataset.gemCopyHidden;
  });
}

function exitBlockCopyMode() {
  const mode = gemBlockCopyMode;
  if (!mode) return;
  gemBlockCopyMode = null;
  if (mode.frame) cancelAnimationFrame(mode.frame);
  setBlockToolbarHidden(false);
  const chrome = document.getElementById('gem-block-copy-chrome');
  if (chrome) chrome.remove();
  mode.cleanups.forEach((cleanup) => {
    try { cleanup(); } catch (_) {}
  });
  mode.docs.forEach((doc) => {
    doc.querySelectorAll('.gem-block-copy-shield,.gem-block-copy-overlay,.gem-block-copy-chrome,#gem-block-copy-style').forEach((el) => {
      el.remove();
    });
  });
}

function toggleBlockCopySelection(blockId) {
  if (!gemBlockCopyMode || !blockId) return;
  const selected = gemBlockCopyMode.selected;
  if (selected.has(blockId)) selected.delete(blockId);
  else selected.add(blockId);
  paintBlockCopySelection();
}

function createBlockCopyChrome() {
  ensureBlockCopyMenuStyles();
  const chrome = document.createElement('div');
  chrome.id = 'gem-block-copy-chrome';
  chrome.className = 'gem-block-copy-chrome';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'e-btn cancel-btn';
  cancel.dataset.gemCopyCancel = 'true';
  cancel.textContent = 'Cancel';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'e-btn e-btn-primary';
  confirm.dataset.gemCopyConfirm = 'true';
  confirm.textContent = copySelectionLabel(1);
  chrome.append(cancel, confirm);
  document.body.appendChild(chrome);
  cancel.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    exitBlockCopyMode();
  });
  confirm.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!gemBlockCopyMode || gemBlockCopyMode.selected.size === 0) return;
    const ids = selectedBlockIdsInEmailOrder();
    exitBlockCopyMode();
    void copyBlocksToClipboard(ids);
  });
}

function installBlockCopyMode(doc) {
  const cleanups = [];
  if (!doc.getElementById('gem-block-copy-style')) {
    const style = doc.createElement('style');
    style.id = 'gem-block-copy-style';
    style.textContent = blockCopyModeCss();
    (doc.head || doc.documentElement).appendChild(style);
  }

  const shield = doc.createElement('div');
  shield.className = 'gem-block-copy-shield';
  doc.body.appendChild(shield);

  outermostPreviewBlocks(doc).forEach((block) => {
    const id = String(block.getAttribute('e-block-id') || '').trim();
    if (!id) return;
    const overlay = doc.createElement('div');
    overlay.className = 'gem-block-copy-overlay';
    overlay.dataset.blockId = id;
    overlay._gemBlock = block;
    doc.body.appendChild(overlay);
  });

  const stopEvent = (event) => {
    const target = event.target;
    if (target && target.closest && target.closest('.gem-block-copy-chrome')) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'click') {
      const overlay = target && target.closest && target.closest('.gem-block-copy-overlay');
      if (overlay) toggleBlockCopySelection(overlay.dataset.blockId || '');
    }
  };
  ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'dragstart', 'mouseover'].forEach((type) => {
    doc.addEventListener(type, stopEvent, true);
    cleanups.push(() => doc.removeEventListener(type, stopEvent, true));
  });

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      exitBlockCopyMode();
      return;
    }
    const target = event.target;
    if (target && target.closest && target.closest('.gem-block-copy-chrome')) return;
    event.preventDefault();
    event.stopPropagation();
  };
  doc.addEventListener('keydown', onKeyDown, true);
  cleanups.push(() => doc.removeEventListener('keydown', onKeyDown, true));

  const onWheel = (event) => {
    if (event.target && event.target.closest && event.target.closest('.gem-block-copy-chrome')) {
      event.preventDefault();
      return;
    }
    const scroller = doc.scrollingElement || doc.documentElement;
    if (!scroller) return;
    let deltaY = event.deltaY;
    let deltaX = event.deltaX;
    if (event.deltaMode === 1) {
      deltaY *= 16;
      deltaX *= 16;
    } else if (event.deltaMode === 2) {
      deltaY *= scroller.clientHeight || 0;
      deltaX *= scroller.clientWidth || 0;
    }
    scroller.scrollTop += deltaY;
    scroller.scrollLeft += deltaX;
    event.preventDefault();
  };
  doc.addEventListener('wheel', onWheel, { capture: true, passive: false });
  cleanups.push(() => doc.removeEventListener('wheel', onWheel, { capture: true }));

  try {
    doc.activeElement && doc.activeElement.blur && doc.activeElement.blur();
  } catch (_) {}

  return cleanups;
}

function startBlockCopyMode(startId) {
  exitBlockCopyMode();
  closeGemCopyMenu();
  const docs = previewIframeDocuments();
  if (!docs.length) {
    gemCopyToast('The email preview is not ready.', 'error');
    return;
  }
  const cleanups = [];
  docs.forEach((doc) => {
    cleanups.push(...installBlockCopyMode(doc));
  });
  createBlockCopyChrome();
  const selected = new Set();
  const start = String(startId || '').trim();
  if (start && docs.some((doc) => Array.from(doc.querySelectorAll('.gem-block-copy-overlay')).some((overlay) => overlay.dataset.blockId === start))) {
    selected.add(start);
  }
  gemBlockCopyMode = { docs, cleanups, selected, frame: 0 };
  setBlockToolbarHidden(true);
  paintBlockCopySelection();
  docs.forEach((doc) => layoutBlockCopyOverlays(doc));
  layoutBlockCopyChrome();
  const track = () => {
    if (!gemBlockCopyMode) return;
    const alive = gemBlockCopyMode.docs.some((doc) => doc.body && doc.body.isConnected);
    if (!alive) {
      exitBlockCopyMode();
      return;
    }
    gemBlockCopyMode.docs.forEach((doc) => {
      try { layoutBlockCopyOverlays(doc); } catch (_) {}
    });
    try { layoutBlockCopyChrome(); } catch (_) {}
    gemBlockCopyMode.frame = requestAnimationFrame(track);
  };
  track();
}

function onGemCopyMenuPointerDown(event) {
  if (!gemCopyMenu) return;
  const target = event.target;
  if (target && gemCopyMenu.contains(target)) return;
  if (target && target.closest && target.closest(`[block-toolbar-button="${GEM_COPY_BLOCKS_BTN_ID}"]`)) return;
  closeGemCopyMenu();
}

function onGemCopyMenuKeyDown(event) {
  if (event.key !== 'Escape') return;
  if (gemCopyMenu) {
    event.preventDefault();
    event.stopPropagation();
    closeGemCopyMenu();
    return;
  }
  exitBlockCopyMode();
}

function bindGemCopyMenuDismiss(doc) {
  if (!doc || !doc.documentElement || doc.documentElement.dataset.gemCopyMenuDismiss === '1') return;
  doc.documentElement.dataset.gemCopyMenuDismiss = '1';
  doc.addEventListener('pointerdown', onGemCopyMenuPointerDown, true);
  doc.addEventListener('keydown', onGemCopyMenuKeyDown, true);
}

function bindGemCopyMenuDismissTree(doc) {
  bindGemCopyMenuDismiss(doc);
  let frames = [];
  try {
    frames = Array.from(doc.querySelectorAll('iframe, frame'));
  } catch (_) {
    return;
  }
  frames.forEach((frame) => {
    let child = null;
    try {
      child = frame.contentDocument || frame.contentWindow?.document || null;
    } catch (_) {
      child = null;
    }
    if (child) bindGemCopyMenuDismissTree(child);
    if (frame.dataset.gemCopyMenuDismissLoad === '1') return;
    frame.dataset.gemCopyMenuDismissLoad = '1';
    frame.addEventListener('load', () => {
      try {
        const next = frame.contentDocument || frame.contentWindow?.document || null;
        if (next) bindGemCopyMenuDismissTree(next);
      } catch (_) {}
    });
  });
}

function bindGemCopyMenuDismissEverywhere() {
  const roots = [document];
  try {
    if (window.top && window.top.document && window.top.document !== document) roots.push(window.top.document);
  } catch (_) {}
  roots.forEach((doc) => bindGemCopyMenuDismissTree(doc));
}

let gemCopyMenuToken = 0;

async function openGemCopyMenu(btn) {
  const token = ++gemCopyMenuToken;
  closeGemCopyMenu();
  bindGemCopyMenuDismissEverywhere();
  ensureBlockCopyMenuStyles();
  const blockId = btn.getAttribute('e-block-id') || '';
  const [stored, template] = await Promise.all([
    readStoredBlockCopy(),
    requestCurrentTemplateId(),
  ]);
  if (token !== gemCopyMenuToken || !btn.isConnected) return;
  const count = stored && Array.isArray(stored.blocks) ? stored.blocks.length : 0;
  const canPaste = !!(stored && template && template.ok && count > 0 && String(stored.templateId || '') === String(template.templateId || ''));
  const menuItems = [
    ['copy-one', 'Copy Block'],
    ['copy-many', 'Copy Multiple Blocks'],
  ];
  if (canPaste) {
    menuItems.push(['paste-above', pasteMenuLabel(count, 'above')]);
    if (count === 1) {
      menuItems.push(['paste-replace', 'Paste & Replace This Block']);
    }
    menuItems.push(['paste-below', pasteMenuLabel(count, 'below')]);
  }
  const menu = document.createElement('div');
  menu.className = 'gem-block-copy-menu';
  menu.setAttribute('role', 'menu');
  menuItems.forEach(([action, label]) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.dataset.action = action;
    item.textContent = label;
    menu.appendChild(item);
  });
  document.body.appendChild(menu);
  const rect = btn.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  let top = rect.bottom + 4;
  let left = rect.left;
  if (left + menuRect.width > window.innerWidth - 8) left = window.innerWidth - menuRect.width - 8;
  if (top + menuRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - menuRect.height - 4);
  menu.style.top = top + 'px';
  menu.style.left = Math.max(8, left) + 'px';
  gemCopyMenu = menu;
  menu.addEventListener('click', (event) => {
    const item = event.target && event.target.closest && event.target.closest('button[data-action]');
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    const action = item.dataset.action;
    closeGemCopyMenu();
    if (action === 'copy-one') void copyBlocksToClipboard(blockId ? [blockId] : []);
    else if (action === 'copy-many') startBlockCopyMode(blockId);
    else if (action === 'paste-above') void pasteBlocksFromClipboard(blockId, 'above');
    else if (action === 'paste-replace') void pasteBlocksFromClipboard(blockId, 'replace');
    else if (action === 'paste-below') void pasteBlocksFromClipboard(blockId, 'below');
  });
}

function setupBlockCopyMenu() {
  if (document.documentElement.dataset.gemBlockCopyMenu === '1') return;
  document.documentElement.dataset.gemBlockCopyMenu = '1';
  bindGemCopyMenuDismissEverywhere();
  if (typeof window.gemDomWatchSubscribe === 'function') {
    window.gemDomWatchSubscribe(() => {
      if (gemCopyMenu) bindGemCopyMenuDismissEverywhere();
    });
  }
}

function currentCopyButton(toolbarEl) {
  return toolbarEl.querySelector(`[block-toolbar-button="${GEM_COPY_BLOCKS_BTN_ID}"]`);
}

function ensureCopyTooltip(btn) {
  const parent = btn && btn.parentElement;
  if (parent && parent.tagName === 'E-TOOLTIP' && parent.getAttribute('e-button-id') === GEM_COPY_BLOCKS_BTN_ID) {
    parent.setAttribute('content', 'Copy/Paste Blocks');
    parent.setAttribute('aria-description', 'Copy/Paste Blocks');
    return parent;
  }
  const tooltip = document.createElement('e-tooltip');
  tooltip.setAttribute('content', 'Copy/Paste Blocks');
  tooltip.setAttribute('e-button-id', GEM_COPY_BLOCKS_BTN_ID);
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('aria-description', 'Copy/Paste Blocks');
  if (btn.parentElement) btn.replaceWith(tooltip);
  tooltip.appendChild(btn);
  return tooltip;
}

function injectCopyBlocksButtonIntoToolbar(toolbarEl) {
  const actions = toolbarEl.querySelector(GEM_TOOLBAR_ACTIONS_SELECTOR);
  if (!actions) return { status: 'skipped', reason: 'no-actions-container' };

  const reorderBtn = toolbarEl.querySelector(GEM_REORDER_BTN_SELECTOR);
  if (!reorderBtn) return { status: 'skipped', reason: 'no-reorder-button' };

  const eBlockId = reorderBtn.getAttribute('e-block-id') || '';
  const existingBtn = currentCopyButton(toolbarEl);
  if (existingBtn) {
    if ((existingBtn.getAttribute('e-block-id') || '') !== eBlockId) {
      if (eBlockId) existingBtn.setAttribute('e-block-id', eBlockId);
      else existingBtn.removeAttribute('e-block-id');
    }
    placeGemToolbarIcon(toolbarEl, ensureCopyTooltip(existingBtn));
    return { status: 'skipped', reason: 'already-present', blockId: eBlockId };
  }

  const tooltip = document.createElement('e-tooltip');
  tooltip.setAttribute('content', 'Copy/Paste Blocks');
  tooltip.setAttribute('e-button-id', GEM_COPY_BLOCKS_BTN_ID);
  tooltip.setAttribute('role', 'tooltip');
  tooltip.setAttribute('aria-description', 'Copy/Paste Blocks');

  const btn = document.createElement('div');
  btn.className = `e-btn e-btn-onlyicon e-btn-on_overlay e-svgclickfix ${GEM_COPY_BLOCKS_BTN_CLASS}`;
  btn.setAttribute('block-toolbar-button', GEM_COPY_BLOCKS_BTN_ID);
  if (eBlockId) btn.setAttribute('e-block-id', eBlockId);
  btn.innerHTML = `
    <e-icon icon="ac-web_add">
      <div aria-hidden="true" class="e-icon-wrapper">
        <div class="e-icon">${GEM_COPY_ICON_GLYPH}</div>
      </div>
    </e-icon>
  `.trim();

  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    if (gemCopyMenu && gemCopyMenu.isConnected) {
      closeGemCopyMenu();
      return;
    }
    openGemCopyMenu(btn);
  });

  tooltip.appendChild(btn);
  placeGemToolbarIcon(toolbarEl, tooltip);
  const inserted = !!toolbarEl.querySelector(`[block-toolbar-button="${GEM_COPY_BLOCKS_BTN_ID}"]`);
  return {
    status: inserted ? 'added' : 'skipped',
    reason: inserted ? '' : 'insert-failed',
    blockId: eBlockId,
  };
}

function blockHasEditableInPreviewIframe(eBlockId) {
  const iframe = document.querySelector(GEM_TARGET_IFRAME_SELECTOR);
  if (!iframe) {
    console.debug(`[Gem][SwapDebug] blockHasEditable("${eBlockId}"): ✗ no iframe matched selector "${GEM_TARGET_IFRAME_SELECTOR}"`);
    return false;
  }

  let doc;
  try {
    doc = iframe.contentDocument || iframe.contentWindow?.document;
  } catch (e) {
    console.debug(`[Gem][SwapDebug] blockHasEditable("${eBlockId}"): ✗ cross-origin error accessing iframe.contentDocument`, e);
    return false;
  }
  if (!doc) {
    console.debug(`[Gem][SwapDebug] blockHasEditable("${eBlockId}"): ✗ iframe.contentDocument is null/undefined`);
    return false;
  }

  try {
    const blockEls = Array.from(doc.querySelectorAll(`[e-block-id="${CSS.escape(eBlockId)}"]`));
    if (!blockEls.length) {
      console.debug(`[Gem][SwapDebug] blockHasEditable("${eBlockId}"): block not in iframe → returning TRUE (allow)`);
      return true;
    }

    const diagnostics = blockEls.map((block, idx) => {
      if (!block || block.nodeType !== Node.ELEMENT_NODE) return { idx, editable: false, reason: 'not-element-node' };
      const selfCE    = !!(block.matches && block.matches('[contenteditable="true"]'));
      const selfEE    = !!(block.matches && block.matches('[e-editable]'));
      const childCE   = !!(block.querySelector && block.querySelector('[contenteditable="true"]'));
      const childEE   = !!(block.querySelector && block.querySelector('[e-editable]'));
      return { idx, editable: selfCE || selfEE || childCE || childEE, selfCE, selfEE, childCE, childEE };
    });

    const result = diagnostics.some((d) => d.editable);
    console.debug(
      `[Gem][SwapDebug] blockHasEditable("${eBlockId}"): found ${blockEls.length} block(s), editable=${result}`,
      diagnostics
    );
    return result;
  } catch (e) {
    console.debug(`[Gem][SwapDebug] blockHasEditable("${eBlockId}"): ✗ querySelectorAll threw`, e);
    return false;
  }
}

function getEditableElementsForBlockEl(blockEl) {
  if (!blockEl || blockEl.nodeType !== Node.ELEMENT_NODE) return [];
  const out = [];
  const seen = new Set();
  const add = (el) => {
    if (!el || seen.has(el)) return;
    if (el.tagName === 'IMG') return;
    seen.add(el);
    out.push(el);
  };
  if (blockEl.matches && blockEl.matches('[contenteditable="true"]')) {
    add(blockEl);
  }
  if (blockEl.matches && blockEl.matches('[e-editable]')) {
    add(blockEl);
  }
  if (blockEl.querySelectorAll) {
    Array.from(blockEl.querySelectorAll('[contenteditable="true"]')).forEach(add);
    Array.from(blockEl.querySelectorAll('[e-editable]')).forEach(add);
  }
  return out;
}

function applyTextSwapForBlock(eBlockId) {
  // Load snippets and derive swap rules from snippet.swapKeywords (case-sensitive matching).
  getSavedSnippets((snippets) => {
    const list = Array.isArray(snippets) ? snippets : [];

    // Build rules from all snippets/keywords. Keywords are unique across snippets (case-sensitive),
    // but keep first defensively.
    const rules = [];
    const seenKeyword = new Set();
    list.forEach((s) => {
      gemNormalizeSwapKeywordsFromSnippet(s).forEach((k) => {
        if (!k.keyword) return;
        // Block Toolbar initiated: skip "Snippets Panel Only" rules
        if (k.initiateFrom === 'panel') return;
        if (!window.gemSwapLocations.allows(k, 'body')) return;
        if (seenKeyword.has(k.keyword)) return;
        seenKeyword.add(k.keyword);
        rules.push({
          keyword: k.keyword,
          mode: k.mode,
          matchRule: k.matchRule,
          snippet: s
        });
      });
    });

    if (rules.length === 0) return;

    // Prefer longer keywords to avoid partial matches eating longer ones
    rules.sort((a, b) => b.keyword.length - a.keyword.length);

    const iframe = document.querySelector(GEM_TARGET_IFRAME_SELECTOR);
    if (!iframe) return;

    let doc;
    try {
      doc = iframe.contentDocument || iframe.contentWindow?.document;
    } catch (e) {
      return;
    }
    if (!doc) return;

    const blockEls = Array.from(doc.querySelectorAll(`[e-block-id="${CSS.escape(eBlockId)}"]`));
    if (!blockEls.length) return;

    // No programmatic priming: the block toolbar only appears after the user
    // hovers the content block, which is already Emarsys's wake path for it.

    const isInsideExistingToken = (node) => {
      let cur = node;
      while (cur) {
        if (cur.nodeType === 1) {
          const el = cur;
          if (el.matches && (el.matches('span[e-token="cust_esl"]') || el.classList.contains('cbNonEditable'))) {
            return true;
          }
        }
        cur = cur.parentNode;
      }
      return false;
    };

    let didChange = false;
    let swapCount = 0;
    const touchedEditables = new Set();
    const processedEditables = new Set();

    blockEls.forEach((blockEl) => {
      const editables = getEditableElementsForBlockEl(blockEl);
      editables.forEach((editable) => {
        if (!editable || processedEditables.has(editable)) return;
        processedEditables.add(editable);

        if (isInsideExistingToken(editable)) return;
        // Runs join text split across inline formatting tags (e.g. `(</span><b>Keyword)`).
        const runs = window.gemTextIndex.collectTextRuns(editable, { tokens: 'skip' });

        runs.forEach((run) => {
          const text = run.text;
          if (!rules.some((r) => text.indexOf(r.keyword) !== -1)) return;

          const matches = [];

          const isWordChar = (ch) => !!ch && /\w/.test(ch);

          // Collect all matches for all rules
          rules.forEach((rule) => {
            const hay = text;
            const needle = rule.keyword;
            let from = 0;
            while (true) {
              const idx = hay.indexOf(needle, from);
              if (idx === -1) break;
              if (rule.matchRule === 'whole') {
                const endIdx = idx + needle.length;
                if (isWordChar(hay[idx - 1]) || isWordChar(hay[endIdx])) {
                  from = endIdx;
                  continue;
                }
              }
              matches.push({
                start: idx,
                end: idx + rule.keyword.length,
                rule
              });
              from = idx + rule.keyword.length;
            }
          });

          if (matches.length === 0) return;

          // Sort by start asc, then longest match first to resolve overlaps
          matches.sort((a, b) => (a.start - b.start) || ((b.end - b.start) - (a.end - a.start)));

          const accepted = [];
          let cursor = 0;
          matches.forEach((m) => {
            if (m.start < cursor) return; // overlap, skip
            const snippet = m.rule.snippet;
            if (!snippet) return;
            const slot = window.gemSnippetSource
              ? window.gemSnippetSource.slotForLocation(snippet, 'body')
              : { contentSource: 'code', content: String(snippet.content || '') };
            if (slot.contentSource === 'code' && typeof snippet.content !== 'string' && !slot.content) return;
            if (slot.contentSource === 'personalization' && !slot.persTokenId) return;
            accepted.push(m);
            cursor = m.end;
          });

          // Last to first so earlier offsets in the run stay valid.
          for (let i = accepted.length - 1; i >= 0; i--) {
            const { rule, start, end } = accepted[i];
            const snippet = rule.snippet;
            const replacement =
              typeof window.gemSnippetSource?.createBodySwapReplacement === 'function'
                ? window.gemSnippetSource.createBodySwapReplacement(doc, snippet, 'body', rule.mode)
                : null;
            if (!replacement) continue;
            if (window.gemTextIndex.replaceRange(doc, run, start, end, replacement, { root: editable })) {
              didChange = true;
              swapCount += 1;
              touchedEditables.add(editable);
            }
          }
        });

        if (touchedEditables.has(editable)) {
          editable.dispatchEvent(new Event('input', { bubbles: true }));
          editable.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });

    if (didChange) {
      // Match 14.0.0: light dirty nudge only. Do NOT call markEmailBodyDirty —
      // its surgical container rewrite rebuilds the preview iframe and jumps
      // scroll back to the top.
      markEmarsysDraftDirty(doc, Array.from(touchedEditables));
      nudgeEmarsysDirtyDetectionViaFocus(doc, Array.from(touchedEditables));
    }

    // Toast feedback (global helper defined in snippets-tab.js; no-op if missing)
    const msg =
      swapCount > 0
        ? `Swapped ${swapCount} keyword${swapCount === 1 ? '' : 's'}.`
        : 'No keywords swapped.';
    try {
      window.gemShowToast && window.gemShowToast(msg, { type: swapCount > 0 ? 'success' : 'info' });
    } catch (_) {}
  });
}

function createEslTokenSpan(doc, name, script) {
  if (window.gemCustEslToken && typeof window.gemCustEslToken.createSpan === 'function') {
    const span = window.gemCustEslToken.createSpan(doc, name, script);
    span.style.backgroundColor = '#6597cf';
    span.style.borderRadius = '.3em';
    span.style.boxShadow = '0 0 0 0.2em #6597cf';
    span.style.color = '#fff';
    return span;
  }
  const encodedTokenContent = JSON.stringify({ script })
    .replace(/%/g, '%25')
    .replace(/ /g, '%20')
    .replace(/\{/g, '%7B')
    .replace(/\|/g, '%7C')
    .replace(/\}/g, '%7D')
    .replace(/"/g, '%22');
  const span = doc.createElement('span');
  span.setAttribute('e-token', 'cust_esl');
  span.setAttribute('token-template', '%22%3C%25=%20script%20%25%3E%22');
  span.setAttribute('token-content', encodedTokenContent);
  span.setAttribute('token-meta', '%7B%7D');
  span.setAttribute('contenteditable', 'false');
  span.className = 'cbNonEditable';
  span.style.backgroundColor = '#6597cf';
  span.style.borderRadius = '.3em';
  span.style.boxShadow = '0 0 0 0.2em #6597cf';
  span.style.color = '#fff';
  span.textContent = name;
  return span;
}

function getSavedSnippets(callback) {
  try {
    if (typeof window.gemLoadSnippets === 'function') {
      window.gemLoadSnippets((snippets) => callback(Array.isArray(snippets) ? snippets : []));
      return;
    }
    chrome.storage.sync.get({ [GEM_SNIPPETS_STORAGE_KEY]: [] }, (result) => {
      const snippets = result && result[GEM_SNIPPETS_STORAGE_KEY];
      callback(Array.isArray(snippets) ? snippets : []);
    });
  } catch (e) {
    callback([]);
  }
}

function deriveTokenNameFromMatch(raw, savedSnippets = []) {
  const s = String(raw || '');

  // Step 1 (new): match against user's saved snippets by exact code match
  // Use the first match's snippet name.
  if (Array.isArray(savedSnippets) && savedSnippets.length) {
    const found = savedSnippets.find((snip) => {
      if (!snip) return false;
      const code = typeof snip.content === 'string' ? snip.content : '';
      return code === s;
    });
    if (found && typeof found.name === 'string' && found.name.trim()) {
      return found.name.trim();
    }
  }

  // If starts with {{ rds.
  if (GEM_ESL_RDS_PREFIX_REGEX.test(s)) {
    const m = s.match(GEM_ESL_RDS_NAME_REGEX);
    if (m && m[0]) {
      // Strip leading "]."
      return m[0].startsWith('].') ? m[0].slice(2) : m[0];
    }
    return GEM_ESL_TOKEN_NAME;
  }

  // Else, if contains contact.<digits>
  const c = s.match(GEM_ESL_CONTACT_NAME_REGEX);
  if (c && c[0]) return c[0];

  return GEM_ESL_TOKEN_NAME;
}

function convertEslToTokensForBlock(eBlockId) {
  getSavedSnippets((savedSnippets) => {
    const iframe = document.querySelector(GEM_TARGET_IFRAME_SELECTOR);
    if (!iframe) return;

    let doc;
    try {
      doc = iframe.contentDocument || iframe.contentWindow?.document;
    } catch (e) {
      return;
    }
    if (!doc) return;

    const blockEls = Array.from(doc.querySelectorAll(`[e-block-id="${CSS.escape(eBlockId)}"]`));
    if (!blockEls.length) return;

  const isInsideExistingToken = (node) => {
    let cur = node;
    while (cur) {
      if (cur.nodeType === 1) {
        const el = cur;
        if (el.matches && (el.matches('span[e-token="cust_esl"]') || el.classList.contains('cbNonEditable'))) {
          return true;
        }
      }
      cur = cur.parentNode;
    }
    return false;
  };

  let didChange = false;
  const touchedEditables = new Set();
  const processedEditables = new Set();

    blockEls.forEach((blockEl) => {
      const editables = getEditableElementsForBlockEl(blockEl);
      editables.forEach((editable) => {
        if (!editable || processedEditables.has(editable)) return;
        processedEditables.add(editable);

        const walker = doc.createTreeWalker(
          editable,
          NodeFilter.SHOW_TEXT,
          {
            acceptNode(node) {
              if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
              // reset regex state due to global flag usage
              GEM_ESL_REGEX.lastIndex = 0;
              if (!GEM_ESL_REGEX.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
              GEM_ESL_REGEX.lastIndex = 0;
              if (isInsideExistingToken(node.parentNode)) return NodeFilter.FILTER_REJECT;
              return NodeFilter.FILTER_ACCEPT;
            }
          }
        );

        const nodes = [];
        let n;
        while ((n = walker.nextNode())) nodes.push(n);

        nodes.forEach((textNode) => {
          const text = textNode.nodeValue;
          GEM_ESL_REGEX.lastIndex = 0;

          const frag = doc.createDocumentFragment();
          let lastIdx = 0;
          let match;

          while ((match = GEM_ESL_REGEX.exec(text)) !== null) {
            const start = match.index;
            const end = start + match[0].length;

            // text before
            if (start > lastIdx) {
              frag.appendChild(doc.createTextNode(text.slice(lastIdx, start)));
            }

            // token
            frag.appendChild(createEslTokenSpan(doc, deriveTokenNameFromMatch(match[0], savedSnippets), match[0]));
            didChange = true;
            touchedEditables.add(editable);

            lastIdx = end;
          }

          // trailing text
          if (lastIdx < text.length) {
            frag.appendChild(doc.createTextNode(text.slice(lastIdx)));
          }

          if (textNode.parentNode) {
            textNode.parentNode.replaceChild(frag, textNode);
          }
        });

        if (didChange) {
          // Notify editor (basic)
          editable.dispatchEvent(new Event('input', { bubbles: true }));
          editable.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });
    });

    // Ensure Emarsys recognizes the draft as modified (dirty)
    if (didChange) {
      markEmarsysDraftDirty(doc, Array.from(touchedEditables));
      // Emarsys appears to only detect dirty state after the user "enters" the block (focus/click).
      // Nudge the edited block through a lightweight focus + click path so the draft becomes dirty
      // without requiring manual user interaction.
      nudgeEmarsysDirtyDetectionViaFocus(doc, Array.from(touchedEditables));
    }
  });
}

function findTinyMCEEditorForElement(doc, el) {
  try {
    const wins = [];
    try {
      if (doc && doc.defaultView) wins.push(doc.defaultView);
    } catch (_) {}
    try {
      wins.push(window);
    } catch (_) {}
    try {
      if (doc && doc.defaultView && doc.defaultView.parent) wins.push(doc.defaultView.parent);
    } catch (_) {}
    try {
      if (doc && doc.defaultView && doc.defaultView.top) wins.push(doc.defaultView.top);
    } catch (_) {}

    let tm = null;
    for (const win of wins) {
      try {
        if (win && (win.tinymce || win.tinyMCE)) {
          tm = win.tinymce || win.tinyMCE;
          break;
        }
      } catch (_) {}
    }
    if (!tm) return null;

    if (el && Array.isArray(tm.editors)) {
      for (const editor of tm.editors) {
        if (!editor) continue;
        try {
          const target = editor.targetElm;
          if (target && (target === el || target.contains(el) || el.contains(target))) {
            return editor;
          }
          const body = editor.getBody && editor.getBody();
          if (body && (body === el || body.contains(el) || el.contains(body))) {
            return editor;
          }
        } catch (_) {}
      }
      // Fall through: editor may be keyed by element id (mce_0) even if targetElm differs.
      try {
        const id = el && el.id;
        if (id && typeof tm.get === 'function') {
          const byId = tm.get(id);
          if (byId) return byId;
        }
      } catch (_) {}
      return null;
    }

    return tm.activeEditor || (Array.isArray(tm.editors) ? tm.editors[0] : null) || null;
  } catch (_) {
    return null;
  }
}

function markEmarsysDraftDirty(doc, editables = []) {
  // 1) Dispatch richer input-ish events from the edited nodes
  editables.forEach((el) => {
    try {
      // InputEvent is often what editors hook for dirty tracking.
      el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertReplacementText', data: '' }));
    } catch (_) {
      // ignore if InputEvent constructor isn't available
    }
    try {
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('keyup', { bubbles: true }));
    } catch (_) {}
  });

  // 2) If TinyMCE is present in the iframe, explicitly mark dirty + fire change
  try {
    const editor = findTinyMCEEditorForElement(doc, editables && editables[0]);
    if (editor) {
      if (typeof editor.setDirty === 'function') editor.setDirty(true);
      if (editor.undoManager && typeof editor.undoManager.add === 'function') editor.undoManager.add();
      if (typeof editor.fire === 'function') editor.fire('change');
    }
  } catch (_) {}

  // 3) Also bubble an input event off the document body as a last-resort signal
  try {
    if (doc.body) doc.body.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (_) {}
}

function dispatchCampaignEditorDirtyHosts(extraDetail) {
  const detail = Object.assign({ source: 'gem-image-alt' }, extraDetail || {});
  const selectors = [
    'vce-iframes-container',
    'cb-content-renderer',
    'vce-preview',
    'cb-desktop-preview',
    'cb-content-preview',
  ];
  selectors.forEach((sel) => {
    try {
      document.querySelectorAll(sel).forEach((host) => {
        ['input', 'change', 'update', 'continuousChange'].forEach((type) => {
          try {
            host.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail }));
          } catch (_) {
            try {
              host.dispatchEvent(new Event(type, { bubbles: true }));
            } catch (_) {}
          }
        });
      });
    } catch (_) {}
  });
}

function findImageEditableNudgeTarget(doc, img) {
  if (!doc || !img) return img;
  try {
    const rect = img.getBoundingClientRect();
    if (rect.width || rect.height) {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const stack = doc.elementsFromPoint(cx, cy);
      for (const el of stack) {
        const tag = (el.tagName || '').toUpperCase();
        if (tag === 'E-VCE-BORDERER' && el.getAttribute('highlight') === 'true') return el;
      }
    }
  } catch (_) {}
  try {
    const bordererEl = doc.querySelector('e-vce-borderer-element');
    if (bordererEl) return bordererEl;
  } catch (_) {}
  return img;
}

function markEmarsysImageAltDirty(doc, img, options = {}) {
  if (!img) return;
  const iframeDoc = doc || img.ownerDocument || document;
  markEmarsysDraftDirty(iframeDoc, [img]);
  dispatchCampaignEditorDirtyHosts({
    eEditable: img.getAttribute?.('e-editable') || null,
    blockId: img.getAttribute?.('e-block-id') || null,
  });
  if (options.nudge === false) return;
  const delay = options.delayMs != null ? options.delayMs : 280;
  const nudgeTarget = findImageEditableNudgeTarget(iframeDoc, img);
  setTimeout(() => {
    try {
      if (!img.isConnected) return;
      nudgeEmarsysDirtyDetectionViaFocus(iframeDoc, [nudgeTarget]);
    } catch (_) {}
  }, delay);
}

function nudgeEmarsysDirtyDetectionViaFocus(doc, editables = []) {
  let target = editables && editables.find((el) => el && typeof el.focus === 'function');
  if (target && target.tagName === 'IMG' && target.hasAttribute('e-editable')) {
    target = findImageEditableNudgeTarget(doc, target);
  }
  if (!target) {
    try {
      console.log('[Gem][DraftDirty]', 'nudge:skip-no-target', { count: (editables || []).length });
    } catch (_) {}
    return;
  }

  const win = doc.defaultView || window;
  const delay = (ms, fn) => {
    try {
      (win.setTimeout || setTimeout)(fn, ms);
    } catch (_) {
      setTimeout(fn, ms);
    }
  };

  const isAlreadyInField = () => {
    try {
      const ae = doc.activeElement;
      if (ae === target) return true;
      if (ae && target.contains && target.contains(ae)) return true;
      if (target.classList && target.classList.contains('mce-edit-focus')) return true;
    } catch (_) {}
    return false;
  };

  const parkFocusOutside = (reason) => {
    try {
      console.log('[Gem][DraftDirty]', 'nudge:park-outside', { reason: reason || null });
    } catch (_) {}
    try {
      if (typeof FocusEvent === 'function') {
        target.dispatchEvent(
          new FocusEvent('focusout', { bubbles: true, cancelable: false, relatedTarget: null })
        );
        target.dispatchEvent(
          new FocusEvent('blur', { bubbles: false, cancelable: false, relatedTarget: null })
        );
      } else {
        target.dispatchEvent(new Event('focusout', { bubbles: true }));
        target.dispatchEvent(new Event('blur'));
      }
    } catch (_) {}
    try {
      target.blur();
    } catch (_) {}
    try {
      if (doc.body) {
        if (!doc.body.hasAttribute('tabindex')) doc.body.setAttribute('tabindex', '-1');
        try {
          doc.body.focus({ preventScroll: true });
        } catch (_) {
          doc.body.focus();
        }
      }
    } catch (_) {}
  };

  // Emarsys enables Save after a real enter then leave. If TinyMCE is already
  // focused (token context menu path), a no-op re-focus + blur does not unlock Save.
  const runEnterLeave = (opts = {}) => {
    const restoreFocusEl = opts.restoreFocusEl || null;
    const coldStart = !!opts.coldStart;

    try {
      console.log('[Gem][DraftDirty]', 'nudge:enter', {
        coldStart,
        targetTag: (target.tagName || '').toLowerCase(),
        targetId: target.id || null,
        eEditable: target.getAttribute?.('e-editable'),
        contentEditable: target.getAttribute?.('contenteditable'),
        activeTag: doc.activeElement && doc.activeElement.tagName
          ? doc.activeElement.tagName.toLowerCase()
          : null,
        saveBefore: (() => {
          const btn = document.querySelector('cb-draft-save-button button');
          return btn ? { disabled: !!btn.disabled } : null;
        })(),
      });
    } catch (_) {}

    try {
      target.focus({ preventScroll: true });
    } catch (_) {
      try {
        target.focus();
      } catch (_) {}
    }

    try {
      const sel = doc.getSelection && doc.getSelection();
      if (sel && typeof sel.removeAllRanges === 'function' && typeof sel.addRange === 'function') {
        const range = doc.createRange();
        const tag = (target.tagName || '').toUpperCase();
        if (tag === 'IMG' || tag === 'E-VCE-BORDERER' || tag === 'E-VCE-BORDERER-ELEMENT') {
          range.selectNode(target);
        } else {
          range.selectNodeContents(target);
        }
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
        try {
          doc.dispatchEvent(new Event('selectionchange', { bubbles: true }));
        } catch (_) {}
      }
    } catch (_) {}

    try {
      const mkPointer = (type) => {
        if (typeof PointerEvent === 'function') {
          return new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            view: win,
            pointerType: 'mouse',
          });
        }
        return new MouseEvent(type, { bubbles: true, cancelable: true, view: win });
      };
      const mkMouse = (type) => new MouseEvent(type, { bubbles: true, cancelable: true, view: win });

      target.dispatchEvent(mkPointer('pointerdown'));
      target.dispatchEvent(mkMouse('mousedown'));
      target.dispatchEvent(mkMouse('mouseup'));
      target.dispatchEvent(mkMouse('click'));
    } catch (_) {}

    delay(0, () => {
      try {
        console.log('[Gem][DraftDirty]', 'nudge:blur-tick', {
          activeTag: doc.activeElement && doc.activeElement.tagName
            ? doc.activeElement.tagName.toLowerCase()
            : null,
          activeIsTarget: doc.activeElement === target,
          coldStart,
        });
      } catch (_) {}

      try {
        if (typeof FocusEvent === 'function') {
          target.dispatchEvent(
            new FocusEvent('focusout', { bubbles: true, cancelable: false, relatedTarget: null })
          );
          target.dispatchEvent(
            new FocusEvent('blur', { bubbles: false, cancelable: false, relatedTarget: null })
          );
        } else {
          target.dispatchEvent(new Event('focusout', { bubbles: true }));
          target.dispatchEvent(new Event('blur'));
        }
      } catch (_) {}
      try {
        target.blur();
      } catch (_) {}

      if (restoreFocusEl && restoreFocusEl !== target && typeof restoreFocusEl.focus === 'function') {
        try {
          restoreFocusEl.focus({ preventScroll: true });
        } catch (_) {
          try {
            restoreFocusEl.focus();
          } catch (_) {}
        }
      } else {
        parkFocusOutside('after-leave');
      }

      try {
        if (typeof window.gemProbeDraftSaveState === 'function') {
          window.gemProbeDraftSaveState('nudge:after-blur', { coldStart });
        }
      } catch (_) {}
    });
  };

  if (isAlreadyInField()) {
    try {
      console.log('[Gem][DraftDirty]', 'nudge:force-cold-start', {
        targetTag: (target.tagName || '').toLowerCase(),
        targetId: target.id || null,
        activeTag: doc.activeElement && doc.activeElement.tagName
          ? doc.activeElement.tagName.toLowerCase()
          : null,
        hasMceEditFocus: !!(target.classList && target.classList.contains('mce-edit-focus')),
      });
    } catch (_) {}
    parkFocusOutside('cold-start');
    // Give Emarsys a beat to leave edit mode before a fresh enter+leave.
    delay(20, () => runEnterLeave({ coldStart: true, restoreFocusEl: null }));
    return;
  }

  const prevActive = doc.activeElement;
  runEnterLeave({
    coldStart: false,
    restoreFocusEl: prevActive && prevActive !== target ? prevActive : null,
  });
}

function markEmarsysTextControlDirty(el) {
  if (!el) return;
  const doc = el.ownerDocument || document;
  try {
    el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'insertText', data: '' }));
  } catch (_) {}
  try {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('keyup', { bubbles: true }));
  } catch (_) {}
  try {
    const host = el.closest(
      'cb-preheader, cb-personalizable-input-with-context, vce-codemirror, vce-html-editor, vce-code-editor'
    );
    if (host && host !== el) {
      host.dispatchEvent(new Event('input', { bubbles: true }));
      host.dispatchEvent(new Event('change', { bubbles: true }));
    }
  } catch (_) {}
  try {
    if (doc.body && doc.body !== el) {
      doc.body.dispatchEvent(new Event('input', { bubbles: true }));
    }
  } catch (_) {}
}

// Gated by debug-logging-gate.js when "Enable debug logging" is off.
const GEM_DRAFT_DIRTY_LOG = '[Gem][DraftDirty]';

function gemProbeDraftSaveState(label, extra) {
  const btn = document.querySelector('cb-draft-save-button button');
  const gemBtn = document.querySelector('gem-cb-draft-save-button button');
  const info = {
    label: String(label || ''),
    t: Date.now(),
    emarsysSave: btn
      ? { disabled: !!btn.disabled, hasDisabledAttr: btn.hasAttribute('disabled') }
      : null,
    gemSave: gemBtn
      ? { disabled: !!gemBtn.disabled, hasDisabledAttr: gemBtn.hasAttribute('disabled') }
      : null,
  };
  if (extra && typeof extra === 'object') Object.assign(info, extra);
  try {
    console.log(GEM_DRAFT_DIRTY_LOG, info);
  } catch (_) {}
  return info;
}

function gemScheduleDraftSaveProbes(baseLabel, delaysMs) {
  const delays = Array.isArray(delaysMs) && delaysMs.length
    ? delaysMs
    : [0, 50, 120, 280, 400, 600, 900, 1300];
  delays.forEach((ms) => {
    setTimeout(() => {
      gemProbeDraftSaveState(`${baseLabel}+${ms}ms`);
    }, ms);
  });
}

window.gemFindTinyMCEEditorForElement = findTinyMCEEditorForElement;
window.gemMarkEmarsysDraftDirty = markEmarsysDraftDirty;
window.gemMarkEmarsysImageAltDirty = markEmarsysImageAltDirty;
window.gemMarkEmarsysTextControlDirty = markEmarsysTextControlDirty;
window.gemNudgeEmarsysDirtyDetectionViaFocus = nudgeEmarsysDirtyDetectionViaFocus;
window.gemProbeDraftSaveState = gemProbeDraftSaveState;
window.gemScheduleDraftSaveProbes = gemScheduleDraftSaveProbes;

function setupEditableImageDoubleClickHandler() {
  console.log("[Gem] Setting up editable image double-click handler");

  // Function to handle double-clicks on editable images within the preview iframe
  function handleImageDoubleClick(event) {
    const target = event.target;

    // Check if the target is an image with [e-editable] attribute
    if (target.tagName === 'IMG' && target.hasAttribute('e-editable')) {
      console.log("[Gem] Double-click detected on editable image:", target);

      // Find the image properties button
      const imagePropsButton = document.querySelector('button[image-toolbar-button="image-properties-plugin"]');

      if (imagePropsButton) {
        console.log("[Gem] Triggering click on image properties button");
        // Simulate a click on the button
        imagePropsButton.click();
      } else {
        console.log("[Gem] Image properties button not found in DOM");
      }
    }
  }

  // Set up a mutation observer to watch for the preview iframe
  window.gemDomWatchSubscribe(function (mutations) {
    mutations.forEach(function (mutation) {
      mutation.addedNodes.forEach(function (node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const iframe = node.classList && node.classList.contains('e-contentblocks-preview__iframe') ?
            node : node.querySelector && node.querySelector('.e-contentblocks-preview__iframe');

          if (iframe) {
            console.log("[Gem] Preview iframe found, attaching double-click handler");

            try {
              const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
              if (iframeDoc && !iframeDoc._gemImageDblClickAttached) {
                iframeDoc._gemImageDblClickAttached = true;
                iframeDoc.addEventListener('dblclick', handleImageDoubleClick, true);
                console.log("[Gem] Double-click handler attached to iframe");
              }
            } catch (error) {
              console.warn("[Gem] Could not attach handler to iframe:", error);
            }
          }
        }
      });
    });
  });

  const existingIframe = document.querySelector('.e-contentblocks-preview__iframe');
  if (existingIframe) {
    console.log("[Gem] Existing preview iframe found, attaching double-click handler");

    try {
      const iframeDoc = existingIframe.contentDocument || existingIframe.contentWindow.document;

      // Add the double-click event listener to the iframe's document
      if (iframeDoc && !iframeDoc._gemImageDblClickAttached) {
        iframeDoc._gemImageDblClickAttached = true;
        iframeDoc.addEventListener('dblclick', handleImageDoubleClick, true);
      }

      console.log("[Gem] Double-click handler attached to existing iframe");
    } catch (error) {
      console.warn("[Gem] Could not attach handler to existing iframe:", error);
    }
  }
}

function setupEslTokenDoubleClickHandler() {
  console.log("[Gem] Setting up ESL token double-click handler (desktop preview iframe)");

  const DESKTOP_IFRAME_SELECTOR = 'iframe.e-contentblocks-preview__iframe-desktop';

  function handleEslTokenDoubleClick(event) {
    const target = event.target;
    if (!target || !target.closest) return;

    // Match the ESL token wrapper (or anything inside it)
    const tokenEl = target.closest('[e-token="cust_esl"]');
    if (!tokenEl) return;

    console.log("[Gem] Double-click detected on ESL token:", tokenEl);

    const insertEslBtn = document.querySelector('.mce-active[aria-label="Insert Emarsys Scripting Language snippet"] button');
    if (insertEslBtn) {
      console.log("[Gem] Triggering click on Insert ESL snippet button");
      insertEslBtn.click();
    } else {
      console.log("[Gem] Insert ESL snippet button not found in DOM");
    }
  }

  function attachToIframe(iframe) {
    if (!iframe) return;
    try {
      const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
      if (!iframeDoc) return;
      if (iframeDoc._gemEslTokenDblClickAttached) return;
      iframeDoc._gemEslTokenDblClickAttached = true;
      iframeDoc.addEventListener('dblclick', handleEslTokenDoubleClick, true);
      console.log("[Gem] ESL token double-click handler attached to desktop iframe");
    } catch (error) {
      console.warn("[Gem] Could not attach ESL token handler to desktop iframe:", error);
    }
  }

  // Watch for the desktop preview iframe to appear
  window.gemDomWatchSubscribe(function (mutations) {
    mutations.forEach(function (mutation) {
      mutation.addedNodes.forEach(function (node) {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const iframe =
          (node.matches && node.matches(DESKTOP_IFRAME_SELECTOR) && node) ||
          (node.querySelector && node.querySelector(DESKTOP_IFRAME_SELECTOR));
        if (iframe) attachToIframe(iframe);
      });
    });
  });

  attachToIframe(document.querySelector(DESKTOP_IFRAME_SELECTOR));
}

function setupPersonalizationTokenDoubleClickHandler() {
  console.log("[Gem] Setting up personalization token double-click handler (desktop preview iframe)");

  const DESKTOP_IFRAME_SELECTOR = 'iframe.e-contentblocks-preview__iframe-desktop';

  function findPersonalizationToolbarButton() {
    return (
      document.querySelector('.mce-active[aria-label="Personalization"] button') ||
      document.querySelector('[aria-label="Personalization"] button') ||
      document.querySelector('.mce-i-personalization')?.closest('button')
    );
  }

  function handlePersonalizationTokenDoubleClick(event) {
    const target = event.target;
    if (!target || !target.closest) return;

    const tokenEl = target.closest('[e-token="personalization"]');
    if (!tokenEl) return;

    console.log("[Gem] Double-click detected on personalization token:", tokenEl);

    const personalizationBtn = findPersonalizationToolbarButton();
    if (personalizationBtn) {
      console.log("[Gem] Triggering click on Personalization toolbar button");
      personalizationBtn.click();
    } else {
      console.log("[Gem] Personalization toolbar button not found in DOM");
    }
  }

  function attachToIframe(iframe) {
    if (!iframe) return;
    try {
      const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
      if (!iframeDoc) return;
      if (iframeDoc._gemPersTokenDblClickAttached) return;
      iframeDoc._gemPersTokenDblClickAttached = true;
      iframeDoc.addEventListener('dblclick', handlePersonalizationTokenDoubleClick, true);
      console.log("[Gem] Personalization token double-click handler attached to desktop iframe");
    } catch (error) {
      console.warn("[Gem] Could not attach personalization token handler to desktop iframe:", error);
    }
  }

  window.gemDomWatchSubscribe(function (mutations) {
    mutations.forEach(function (mutation) {
      mutation.addedNodes.forEach(function (node) {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const iframe =
          (node.matches && node.matches(DESKTOP_IFRAME_SELECTOR) && node) ||
          (node.querySelector && node.querySelector(DESKTOP_IFRAME_SELECTOR));
        if (iframe) attachToIframe(iframe);
      });
    });
  });

  attachToIframe(document.querySelector(DESKTOP_IFRAME_SELECTOR));
}

function setupImagePropertiesEnterKeyHandler() {
  console.log("[Gem] Setting up Image Properties Enter key handler");

  /** Topmost `.e-dialog__container` when its title is Image Properties, else null. */
  function getTopmostImagePropertiesDialog() {
    const dialogs = document.querySelectorAll('.e-dialog__container');
    if (dialogs.length === 0) return null;

    const topmostDialog = dialogs[dialogs.length - 1];
    const titleElement = topmostDialog.querySelector('.e-dialog__title, h2, .dialog-title');
    if (!titleElement) return null;

    const titleText = titleElement.textContent || titleElement.innerText || '';
    if (!titleText.trim().toLowerCase().includes('image properties')) return null;
    return topmostDialog;
  }

  // Function to check if current focus is on a disallowed input
  function isFocusOnDisallowedInput() {
    const activeElement = document.activeElement;
    if (!activeElement) return false;

    // Allow focus in "Image alternative text" input
    if (activeElement.placeholder === 'Image alternative text') {
      return false;
    }

    // Check if focused element is a search input (disallowed)
    const isSearchInput = activeElement.matches('input[type="search"]') ||
                         activeElement.classList.contains('e-input-search') ||
                         activeElement.classList.contains('gem-favorite-images-search') ||
                         activeElement.classList.contains('gem-seen-images-search');

    return isSearchInput;
  }

  /** Emarsys often commits dimension fields only on blur; skip search inputs we use for Gem pickers. */
  function shouldCommitImagePropertyField(el) {
    if (!el || !el.matches) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return false;
    if (el.matches('input[type="search"]')) return false;
    if (
      el.classList.contains('e-input-search') ||
      el.classList.contains('gem-favorite-images-search') ||
      el.classList.contains('gem-seen-images-search')
    ) {
      return false;
    }
    return true;
  }

  function blurAndCommitImagePropertyField(el) {
    if (!el) return;
    try {
      el.blur();
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (_) {}
  }

  // Handle Enter key presses
  function handleEnterKey(event) {
    if (event.key !== 'Enter') return;

    const addFavModal = document.getElementById('gem-favorite-image-meta-modal');
    if (addFavModal && document.body.contains(addFavModal)) {
      const saveBtn = addFavModal.querySelector('.gem-favorite-image-meta-save');
      if (saveBtn) {
        saveBtn.click();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    const imagePropsDialog = getTopmostImagePropertiesDialog();
    if (!imagePropsDialog) return;

    // Check if focus is on a disallowed input
    if (isFocusOnDisallowedInput()) return;

    // Emarsys often does not commit field values (alt text, width/height, etc.) until blur.
    try {
      const ae = document.activeElement;
      if (ae && imagePropsDialog.contains(ae) && shouldCommitImagePropertyField(ae)) {
        blurAndCommitImagePropertyField(ae);
      }
    } catch (_) {}

    // OK on the same dialog we validated (not an older `.e-dialog__container` in the tree)
    const okButton = imagePropsDialog.querySelector('button.ok-btn');
    if (okButton) {
      console.log("[Gem] Enter key pressed in Image Properties dialog, clicking OK button");
      okButton.click();
      event.preventDefault();
      event.stopPropagation();
    }
  }

  // Add the keydown event listener to the document
  document.addEventListener('keydown', handleEnterKey, true);

  console.log("[Gem] Image Properties Enter key handler attached");
}

function setupImagePropertiesTabToggleShortcut() {
  console.log("[Gem] Setting up Image Properties tab toggle shortcut (CMD+D / CTRL+D)");

  // Function to check if Image Properties dialog is open
  function isImagePropertiesDialogOpen() {
    const dialogs = document.querySelectorAll('.e-dialog__container');
    if (dialogs.length === 0) return false;

    // Check if any dialog contains "Image Properties" in the title
    for (const dialog of dialogs) {
      const titleElement = dialog.querySelector('.e-dialog__title, h2, .dialog-title');
      if (titleElement) {
        const titleText = titleElement.textContent || titleElement.innerText || '';
        if (titleText.trim().toLowerCase().includes('image properties')) {
          return true;
        }
      }
    }
    return false;
  }

  // Handle CMD+D / CTRL+D key presses
  function handleTabToggleShortcut(event) {
    // Check if CMD+D (Mac) or CTRL+D (Windows/Linux)
    const isCmdOrCtrlD = (event.metaKey || event.ctrlKey) && event.key === 'd';
    if (!isCmdOrCtrlD) return;

    // Check if Image Properties dialog is open
    if (!isImagePropertiesDialogOpen()) return;

    // Find the desktop and mobile tabs
    const desktopTab = document.querySelector('.e-tabs-dialogheader [data-tab="desktop"]');
    const mobileTab = document.querySelector('.e-tabs-dialogheader [data-tab="mobile"]');

    if (!desktopTab || !mobileTab) {
      console.log("[Gem] Desktop or mobile tab not found");
      return;
    }

    // Check which tab is currently active and toggle to the other one
    if (desktopTab.classList.contains('e-tabs__title-active')) {
      console.log("[Gem] Toggling from Desktop to Mobile tab");
      mobileTab.click();
    } else if (mobileTab.classList.contains('e-tabs__title-active')) {
      console.log("[Gem] Toggling from Mobile to Desktop tab");
      desktopTab.click();
    } else {
      console.log("[Gem] No active tab found, defaulting to Desktop");
      desktopTab.click();
    }

    // Prevent default browser behavior (bookmark dialog on Ctrl+D)
    event.preventDefault();
    event.stopPropagation();
  }

  // Add the keydown event listener to the document
  document.addEventListener('keydown', handleTabToggleShortcut, true);

  console.log("[Gem] Image Properties tab toggle shortcut handler attached");
}

// Wait for page to be ready before initializing
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeContentBlockToolbar);
} else {
  initializeContentBlockToolbar();
}
