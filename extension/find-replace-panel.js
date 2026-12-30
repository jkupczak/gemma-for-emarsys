console.log('[Gem] find-replace-panel.js loaded');

(function () {
  'use strict';

  const dom = () => window.gemFindReplaceDom;
  const backpack = () => window.gemFindReplaceBackpack;
  const TAB_ID = 'gem-find-replace-tab';
  const PANEL_TAG = 'gem-find-replace';
  const STORAGE_KEY = 'gemFindReplacePresets';
  const SESSION_STATE_KEY = 'gemFindReplacePanelStateV2';
  const PREFS_KEY = 'gemFindReplacePanelPrefs';
  const MAX_DISPLAY_LOCATIONS = 40;

  const FIND_REPLACE_ICON_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="var(--token-icon-default-text)" aria-hidden="true"><path d="M164-560q14-103 91.5-171.5T440-800q59 0 110.5 22.5T640-716v-84h80v240H480v-80h120q-29-36-69.5-58T440-720q-72 0-127 45.5T244-560h-80Zm620 440L608-296q-36 27-78.5 41.5T440-240q-59 0-110.5-22.5T240-324v84h-80v-240h240v80H280q29 36 69.5 58t90.5 22q72 0 127-45.5T636-480h80q-5 36-18 67.5T664-352l176 176-56 56Z"/></svg>';

  const SCOPE_LABELS = {
    subject: 'the subject line',
    preview: 'the preview text',
    body: 'the email body',
    alt: 'image ALT text',
  };

  let savedPresets = [];
  let loadedPresetId = null;
  let lastMatchResults = null;
  let pendingReplacePlan = null;
  // Fields changed by the last replace, for the Undo button.
  let lastReplacement = null;
  // Languages in the open email. `ticked` stays null until the user changes a tick, so the
  // panel keeps following the open language.
  let languageState = { locales: [], selected: null, currentOnly: false, ticked: null };
  let scanRun = 0;
  let panelMode = 'text';
  // Remembered between emails: Text or Tokens, Search in, All languages, and the last replacement token.
  let panelPrefs = { mode: 'text', scopes: null, allLanguages: false, lastUsedToken: '' };
  let panelPrefsLoaded = false;
  const emptyTokenState = () => ({
    found: [], picked: new Set(), snippets: [], persTokens: [], choice: '', replaceWith: 'token', listRun: 0,
  });
  let tokenState = emptyTokenState();
  let stopLanguageWatch = null;
  let persistPanelStateTimer = null;
  let globalTabHandlerBound = false;
  let panelHandlersBound = false;

  // Gated by debug-logging-gate.js when "Enable debug logging" is off.
  const FR_LOG = '[Gem][FindReplace]';

  function frLog(...args) {
    try {
      console.log(FR_LOG, ...args);
    } catch (_) {}
  }

  function showToast(message, type, duration = 3000) {
    window.gemShowToast && window.gemShowToast(message, { type, duration });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function defaultScopes() {
    return { subject: true, preview: true, body: true, alt: true };
  }

  function normalizeScopes(scopes) {
    const src = scopes && typeof scopes === 'object' ? scopes : {};
    return {
      subject: src.subject !== false,
      preview: src.preview !== false,
      body: src.body !== false,
      alt: src.alt !== false,
    };
  }

  function normalizePreset(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const find = String(raw.find ?? '').trim();
    if (!find) return null;
    return {
      id: String(raw.id || '').trim() || `fr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      find,
      replace: String(raw.replace ?? ''),
      isRegex: !!raw.isRegex,
      matchCase: !!raw.matchCase,
      wholeWord: !!raw.wholeWord,
      scopes: normalizeScopes(raw.scopes),
    };
  }

  function normalizePresetState(raw) {
    const items = Array.isArray(raw?.items) ? raw.items : [];
    return {
      version: 1,
      items: items.map(normalizePreset).filter(Boolean),
    };
  }

  function normalizeMatchResultsSnapshot(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const counts = raw.counts;
    if (!counts || typeof counts !== 'object') return null;
    return {
      counts: {
        subject: Number(counts.subject) || 0,
        preview: Number(counts.preview) || 0,
        body: Number(counts.body) || 0,
        alt: Number(counts.alt) || 0,
      },
      languageCounts: Array.isArray(raw.languageCounts) ? raw.languageCounts : [],
      locations: Array.isArray(raw.locations) ? raw.locations.slice(0, MAX_DISPLAY_LOCATIONS) : [],
      hiddenLocationCount: Number(raw.hiddenLocationCount) || 0,
      scopes: normalizeScopes(raw.scopes),
    };
  }

  function normalizeStoredPanelState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    return {
      find: String(raw.find ?? ''),
      replace: String(raw.replace ?? ''),
      isRegex: !!raw.isRegex,
      matchCase: !!raw.matchCase,
      wholeWord: !!raw.wholeWord,
      loadedPresetId: raw.loadedPresetId ? String(raw.loadedPresetId) : null,
      matchResults: normalizeMatchResultsSnapshot(raw.matchResults),
    };
  }

  function readStoredPanelState() {
    try {
      const raw = sessionStorage.getItem(SESSION_STATE_KEY);
      if (!raw) return null;
      return normalizeStoredPanelState(JSON.parse(raw));
    } catch (_) {
      return null;
    }
  }

  function serializePanelState() {
    const state = readFormState();
    if (!state) return null;
    return {
      version: 2,
      find: state.find,
      replace: state.replace,
      isRegex: state.isRegex,
      matchCase: state.matchCase,
      wholeWord: state.wholeWord,
      loadedPresetId: loadedPresetId || null,
      // Token searches are not restored, so neither are their results.
      matchResults: panelMode === 'text' ? lastMatchResults : null,
    };
  }

  function persistPanelState() {
    if (!isFindReplaceActive()) return;
    const payload = serializePanelState();
    if (!payload) return;
    try {
      sessionStorage.setItem(SESSION_STATE_KEY, JSON.stringify(payload));
    } catch (_) {}
  }

  function persistPanelStateDebounced() {
    clearTimeout(persistPanelStateTimer);
    persistPanelStateTimer = setTimeout(persistPanelState, 250);
  }

  function clearStoredPanelState() {
    try {
      sessionStorage.removeItem(SESSION_STATE_KEY);
    } catch (_) {}
  }

  function restorePanelStateFromStorage() {
    const stored = readStoredPanelState();
    if (!stored) {
      syncActionButtonState();
      return;
    }

    writeFormState(
      {
        find: stored.find,
        replace: stored.replace,
        isRegex: stored.isRegex,
        matchCase: stored.matchCase,
        wholeWord: stored.wholeWord,
        scopes: panelPrefs.scopes || defaultScopes(),
      },
      stored.loadedPresetId
    );

    if (stored.matchResults) {
      renderMatchResults(stored.matchResults);
    }
  }

  function generatePresetId() {
    return `fr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function hideNonRouterOutletChildren(navContent) {
    Array.from(navContent.children).forEach((child) => {
      if (child.tagName === 'ROUTER-OUTLET') return;
      if (child.tagName === 'GEM-FIND-REPLACE') return;
      if (child.dataset && child.dataset.gemHiddenByFindReplace === 'true') return;
      if (child.dataset) {
        child.dataset.gemHiddenByFindReplace = 'true';
        child.dataset.gemFindReplacePrevDisplay = child.style.display || '';
      }
      child.style.display = 'none';
    });
  }

  function restoreHiddenNavChildren(navContent) {
    navContent.querySelectorAll('[data-gem-hidden-by-find-replace="true"]').forEach((el) => {
      const prev = el.dataset ? el.dataset.gemFindReplacePrevDisplay || '' : '';
      el.style.display = prev;
      if (el.dataset) {
        delete el.dataset.gemHiddenByFindReplace;
        delete el.dataset.gemFindReplacePrevDisplay;
      }
    });
  }

  function isFindReplaceActive() {
    return !!document.querySelector(PANEL_TAG);
  }

  function createFindReplaceTabHTML() {
    return `
<cb-vertical-tab id="${TAB_ID}" value="tooltips.findReplace" icon="find-replace">
  <e-verticalnav-item class="gem-e-verticalnav-item">
    <div class="e-verticalnavitem">
      <e-tooltip placement="right" content="Gemma Find and Replace" role="tooltip" aria-description="Gemma Find and Replace">
        <div class="e-verticalnavitem__icon e-svgclickfix">
          <gem-e-icon icon="gem-find-replace">
            <div aria-hidden="true" class="e-icon-wrapper">
              <div class="e-icon">${FIND_REPLACE_ICON_SVG}</div>
            </div>
          </gem-e-icon>
        </div>
      </e-tooltip>
      <div class="e-verticalnavitem__value">Gemma Find and Replace</div>
    </div>
  </e-verticalnav-item>
</cb-vertical-tab>
    `.trim();
  }

  function createFindReplacePanelHTML() {
    return `
<${PANEL_TAG} class="scrollable gem-find-replace-panel">
  <div class="e-section">
    <div class="e-section__header">
      <div class="e-section__title">Gemma Find and Replace <sup>BETA</sup></div>
    </div>
    <div class="e-section__content">
      <div class="gem-find-replace-options gem-find-replace-modes e-margin-bottom-s" role="group" aria-label="What to find">
        <button type="button" class="gem-find-replace-option-toggle gem-find-replace-option-toggle--active" data-mode="text" aria-pressed="true"><span class="gem-find-replace-option-label">Text</span></button>
        <button type="button" class="gem-find-replace-option-toggle" data-mode="tokens" aria-pressed="false"><span class="gem-find-replace-option-label">Tokens</span></button>
      </div>
      <div data-mode-only="text">
      <div class="gem-find-replace-field e-margin-bottom-s">
        <label class="gem-find-replace-label" for="gem-find-replace-find">Find</label>
        <div class="gem-settings-input-wrap">
          <input id="gem-find-replace-find" class="e-input gem-find-replace-find" type="text" autocomplete="off" spellcheck="false" />
        </div>
        <div class="gem-find-replace-options">
          <button type="button" class="gem-find-replace-option-toggle" data-role="findRegexToggle" aria-pressed="false">
            <span class="gem-find-replace-option-icon" aria-hidden="true">.*</span>
            <span class="gem-find-replace-option-label">Regular expression</span>
          </button>
          <button type="button" class="gem-find-replace-option-toggle" data-role="matchCaseToggle" aria-pressed="false">
            <span class="gem-find-replace-option-icon" aria-hidden="true">Aa</span>
            <span class="gem-find-replace-option-label">Match case</span>
          </button>
          <button type="button" class="gem-find-replace-option-toggle" data-role="wholeWordToggle" aria-pressed="false">
            <span class="gem-find-replace-option-icon" aria-hidden="true">ab</span>
            <span class="gem-find-replace-option-label">Whole word</span>
          </button>
        </div>
      </div>
      <div class="gem-find-replace-field e-margin-bottom-s">
        <label class="gem-find-replace-label" for="gem-find-replace-replace">Replace with</label>
        <input id="gem-find-replace-replace" class="e-input gem-find-replace-replace" type="text" autocomplete="off" spellcheck="false" />
      </div>
      </div>
      <div data-mode-only="tokens" hidden>
        <div class="gem-find-replace-field e-margin-bottom-s">
          <div class="gem-find-replace-label gem-find-replace-token-title">
            <span>Find tokens used in this email</span>
            <button type="button" class="gem-find-replace-link" data-role="refreshTokens">Refresh</button>
          </div>
          <div class="gem-find-replace-token-list" data-role="tokenList"></div>
        </div>
        <div class="gem-find-replace-field e-margin-bottom-s">
          <div class="gem-find-replace-label">Replace with</div>
          <div class="gem-find-replace-options gem-find-replace-modes" role="group" aria-label="Replace with">
            <button type="button" class="gem-find-replace-option-toggle gem-find-replace-option-toggle--active" data-replace-with="token" aria-pressed="true"><span class="gem-find-replace-option-label">Another token</span></button>
            <button type="button" class="gem-find-replace-option-toggle" data-replace-with="text" aria-pressed="false"><span class="gem-find-replace-option-label">Plain text</span></button>
          </div>
          <div data-replace-only="token">
            <input class="e-input gem-find-replace-token-filter" data-role="tokenFilter" type="text" autocomplete="off" spellcheck="false" placeholder="Filter snippets and tokens" aria-label="Filter snippets and tokens" />
            <select class="gem-find-replace-token-choice" data-role="tokenChoice" size="7" aria-label="Replacement token"></select>
          </div>
          <div data-replace-only="text" hidden>
            <input class="e-input gem-find-replace-token-filter" data-role="tokenText" type="text" autocomplete="off" spellcheck="false" placeholder="Leave empty to remove the token" aria-label="Replacement text" />
          </div>
        </div>
      </div>
      <fieldset class="gem-find-replace-scopes e-margin-bottom-s">
        <legend class="gem-find-replace-label">Search in</legend>
        <label class="gem-find-replace-scope"><input type="checkbox" data-scope="subject" checked /> Subject Line</label>
        <label class="gem-find-replace-scope" data-mode-only="text"><input type="checkbox" data-scope="preview" checked /> Preview Text</label>
        <label class="gem-find-replace-scope"><input type="checkbox" data-scope="body" checked /> Email Body</label>
        <label class="gem-find-replace-scope"><input type="checkbox" data-scope="alt" checked /> Image ALT Text</label>
      </fieldset>
      <fieldset class="gem-find-replace-scopes gem-find-replace-languages e-margin-bottom-s" data-role="languages" hidden></fieldset>
      <button type="button" class="e-btn gem-find-replace-find-matches" data-role="findMatchesBtn" disabled>Find Matches</button>
      <div class="gem-find-replace-match-results" data-role="matchResults" hidden></div>
      <button type="button" class="e-btn e-btn-primary gem-find-replace-apply e-margin-top-s" data-role="applyBtn" disabled>Gemma Find and Replace</button>
      <div class="gem-find-replace-replace-preview" data-role="replacePreview" hidden>
        <div class="gem-find-replace-label gem-find-replace-replace-preview-title">Replace preview</div>
        <div class="gem-find-replace-replace-preview-list" data-role="replacePreviewList"></div>
        <div class="gem-find-replace-replace-preview-actions">
          <button type="button" class="e-btn e-btn-primary gem-find-replace-confirm-replace" data-role="confirmReplaceBtn">Replace</button>
          <button type="button" class="e-btn gem-find-replace-cancel-replace" data-role="cancelReplaceBtn">Cancel</button>
        </div>
      </div>
      <button type="button" class="e-btn gem-find-replace-undo e-margin-top-s" data-role="undoBtn" hidden></button>
      <div class="gem-find-replace-actions e-margin-top-s">
        <button type="button" class="e-btn gem-find-replace-save" data-role="saveBtn" data-mode-only="text">Save</button>
        <button type="button" class="e-btn gem-find-replace-clear" data-role="clearBtn">Clear</button>
      </div>
      <div class="gem-find-replace-saved-section e-margin-top-m" data-mode-only="text">
        <div class="gem-find-replace-label gem-find-replace-saved-title">Saved</div>
        <div class="gem-find-replace-saved-list" data-role="savedList">
          <div class="gem-find-replace-saved-empty">No saved find and replace presets yet.</div>
        </div>
      </div>
    </div>
  </div>
</${PANEL_TAG}>
    `.trim();
  }

  function getPanelRoot() {
    return document.querySelector(PANEL_TAG);
  }

  function getFormElements() {
    const panel = getPanelRoot();
    if (!panel) return null;
    return {
      panel,
      findInput: panel.querySelector('#gem-find-replace-find'),
      replaceInput: panel.querySelector('#gem-find-replace-replace'),
      regexToggle: panel.querySelector('[data-role="findRegexToggle"]'),
      matchCaseToggle: panel.querySelector('[data-role="matchCaseToggle"]'),
      wholeWordToggle: panel.querySelector('[data-role="wholeWordToggle"]'),
      scopeInputs: panel.querySelectorAll('[data-scope]'),
      tokenList: panel.querySelector('[data-role="tokenList"]'),
      tokenFilter: panel.querySelector('[data-role="tokenFilter"]'),
      tokenChoice: panel.querySelector('[data-role="tokenChoice"]'),
      tokenText: panel.querySelector('[data-role="tokenText"]'),
      languages: panel.querySelector('[data-role="languages"]'),
      undoBtn: panel.querySelector('[data-role="undoBtn"]'),
      findMatchesBtn: panel.querySelector('[data-role="findMatchesBtn"]'),
      matchResults: panel.querySelector('[data-role="matchResults"]'),
      applyBtn: panel.querySelector('[data-role="applyBtn"]'),
      replacePreview: panel.querySelector('[data-role="replacePreview"]'),
      replacePreviewList: panel.querySelector('[data-role="replacePreviewList"]'),
      confirmReplaceBtn: panel.querySelector('[data-role="confirmReplaceBtn"]'),
      cancelReplaceBtn: panel.querySelector('[data-role="cancelReplaceBtn"]'),
      saveBtn: panel.querySelector('[data-role="saveBtn"]'),
      clearBtn: panel.querySelector('[data-role="clearBtn"]'),
      savedList: panel.querySelector('[data-role="savedList"]'),
    };
  }

  function readFormState() {
    const els = getFormElements();
    if (!els) return null;
    const scopes = defaultScopes();
    els.scopeInputs.forEach((input) => {
      const key = input.getAttribute('data-scope');
      if (key && Object.prototype.hasOwnProperty.call(scopes, key)) {
        scopes[key] = !!input.checked;
      }
    });
    return {
      find: String(els.findInput.value || ''),
      replace: String(els.replaceInput.value || ''),
      isRegex: els.regexToggle.classList.contains('gem-find-replace-option-toggle--active'),
      matchCase: els.matchCaseToggle.classList.contains('gem-find-replace-option-toggle--active'),
      wholeWord: els.wholeWordToggle.classList.contains('gem-find-replace-option-toggle--active'),
      scopes,
    };
  }

  function setOptionToggleState(button, active) {
    if (!button) return;
    button.classList.toggle('gem-find-replace-option-toggle--active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  function writeFormState(state, presetId = null) {
    const els = getFormElements();
    if (!els || !state) return;
    els.findInput.value = state.find ?? '';
    els.replaceInput.value = state.replace ?? '';
    setOptionToggleState(els.regexToggle, !!state.isRegex);
    setOptionToggleState(els.matchCaseToggle, !!state.matchCase);
    setOptionToggleState(els.wholeWordToggle, !!state.wholeWord);
    const scopes = normalizeScopes(state.scopes);
    els.scopeInputs.forEach((input) => {
      const key = input.getAttribute('data-scope');
      if (key && Object.prototype.hasOwnProperty.call(scopes, key)) {
        input.checked = scopes[key];
      }
    });
    loadedPresetId = presetId;
    syncWholeWordState();
    syncActionButtonState();
    renderSavedPresetsList();
  }

  function syncWholeWordState() {
    const els = getFormElements();
    if (!els?.wholeWordToggle) return;
    const isRegex = els.regexToggle.classList.contains('gem-find-replace-option-toggle--active');
    els.wholeWordToggle.disabled = isRegex;
    if (isRegex) {
      els.wholeWordToggle.classList.remove('gem-find-replace-option-toggle--active');
      els.wholeWordToggle.setAttribute('aria-pressed', 'false');
    }
  }

  /** Areas to search. Tokens aren't allowed in the preview text. */
  function searchScopes(state) {
    const scopes = normalizeScopes(state.scopes);
    if (panelMode === 'tokens') scopes.preview = false;
    return scopes;
  }

  function setPressed(buttons, isActive) {
    buttons.forEach((button) => setOptionToggleState(button, isActive(button)));
  }

  function normalizePanelPrefs(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      mode: src.mode === 'tokens' ? 'tokens' : 'text',
      scopes: src.scopes ? normalizeScopes(src.scopes) : null,
      allLanguages: !!src.allLanguages,
      lastUsedToken: typeof src.lastUsedToken === 'string' ? src.lastUsedToken : '',
    };
  }

  function savePanelPrefs(patch) {
    panelPrefs = { ...panelPrefs, ...patch };
    if (!chrome?.storage?.local) return;
    chrome.storage.local.set({ [PREFS_KEY]: panelPrefs });
  }

  function loadPanelPrefs(callback) {
    const apply = (raw) => {
      panelPrefs = normalizePanelPrefs(raw);
      panelPrefsLoaded = true;
      callback();
    };
    if (!chrome?.storage?.local) {
      apply(null);
      return;
    }
    chrome.storage.local.get({ [PREFS_KEY]: null }, (res) => apply(res[PREFS_KEY]));
  }

  function rememberSearchScopes() {
    const state = readFormState();
    if (state) savePanelPrefs({ scopes: normalizeScopes(state.scopes) });
  }

  function setPanelMode(mode) {
    const els = getFormElements();
    if (!els) return;
    panelMode = mode;
    savePanelPrefs({ mode });
    setPressed(els.panel.querySelectorAll('[data-mode]'), (button) => button.dataset.mode === mode);
    els.panel.querySelectorAll('[data-mode-only]').forEach((el) => {
      el.hidden = el.dataset.modeOnly !== mode;
    });
    discardResults();
    syncActionButtonState();
    if (mode === 'tokens') {
      renderTokenList('Reading tokens…');
      loadReplacementTokens().then(refreshTokenList);
    }
  }

  function setReplaceWith(kind) {
    const els = getFormElements();
    if (!els) return;
    tokenState.replaceWith = kind;
    setPressed(els.panel.querySelectorAll('[data-replace-with]'), (button) => button.dataset.replaceWith === kind);
    els.panel.querySelectorAll('[data-replace-only]').forEach((el) => {
      el.hidden = el.dataset.replaceOnly !== kind;
    });
  }

  async function loadReplacementTokens() {
    const state = tokenState;
    state.snippets = await new Promise((resolve) => window.getSnippets((list) => resolve(list || [])));
    renderTokenChoices();
    // Fetched from Emarsys, so don't hold up the list for them.
    window.gemEnsurePersonalizationTokensLoaded?.().then((tokens) => {
      state.persTokens = tokens || [];
      if (state === tokenState) renderTokenChoices();
    });
  }

  function replacementTokenItems() {
    return tokenState.snippets
      .map((snippet) => ({
        value: `snippet:${snippet.id}`,
        label: String(snippet.name || '').trim(),
      }))
      .concat(
        tokenState.persTokens.map((token) => ({
          value: `pers:${token._id}`,
          label: String(token.displayName || token.name || '').trim(),
        }))
      );
  }

  function rememberLastUsedToken() {
    const value = String(tokenState.choice || '').trim();
    if (!value || panelPrefs.lastUsedToken === value) return;
    savePanelPrefs({ lastUsedToken: value });
  }

  function renderTokenChoices() {
    const els = getFormElements();
    if (!els?.tokenChoice) return;
    const filter = els.tokenFilter.value.trim().toLowerCase();
    const matches = (item) => item.label && item.label.toLowerCase().includes(filter);
    const optionHtml = (item) => `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`;
    const group = (label, items) => {
      const options = items
        .filter(matches)
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
        .map(optionHtml);
      return options.length ? `<optgroup label="${label}">${options.join('')}</optgroup>` : '';
    };
    const recent = replacementTokenItems().find((item) => item.value === panelPrefs.lastUsedToken);
    els.tokenChoice.innerHTML =
      (recent && matches(recent) ? `<optgroup label="Recently used">${optionHtml(recent)}</optgroup>` : '') +
      group(
        'Gemma snippets',
        tokenState.snippets.map((snippet) => ({
          value: `snippet:${snippet.id}`,
          label: String(snippet.name || '').trim(),
        }))
      ) +
      group(
        'Personalization tokens',
        tokenState.persTokens.map((token) => ({
          value: `pers:${token._id}`,
          label: String(token.displayName || token.name || '').trim(),
        }))
      );
    els.tokenChoice.value = tokenState.choice;
  }

  /** The chosen replacement, or null when none is chosen yet. */
  function readTokenReplacement() {
    if (tokenState.replaceWith === 'text') return { text: getFormElements()?.tokenText.value ?? '' };
    const snippet = tokenState.snippets.find((item) => `snippet:${item.id}` === tokenState.choice);
    if (snippet) return { snippet };
    const persToken = tokenState.persTokens.find((item) => `pers:${item._id}` === tokenState.choice);
    return persToken ? { persToken } : null;
  }

  function renderTokenList(message) {
    const els = getFormElements();
    if (!els?.tokenList) return;
    if (message || !tokenState.found.length) {
      els.tokenList.innerHTML = `<div class="gem-find-replace-token-empty">${escapeHtml(message || 'No tokens in the ticked areas and languages.')}</div>`;
      return;
    }
    const areas = { subject: 'Subject', body: 'Body', alt: 'ALT' };
    els.tokenList.innerHTML = tokenState.found.map((item, index) => {
      const where = Object.keys(areas)
        .filter((scope) => item.counts[scope])
        .map((scope) => `${areas[scope]} ${item.counts[scope]}`)
        .join(' · ');
      const code = String(item.code ?? '');
      const charCount = code.length;
      const charLabel = charCount === 1 ? '1 character' : `${charCount} characters`;
      return `
        <label class="gem-find-replace-token" title="${escapeHtml(code)}">
          <input type="checkbox" data-token-index="${index}"${tokenState.picked.has(item.key) ? ' checked' : ''} />
          <span class="gem-find-replace-token-text">
            <span class="gem-find-replace-token-head">
              <span class="gem-find-replace-token-name">${escapeHtml(item.name)}</span>
              <span class="gem-find-replace-token-chars">${charLabel}</span>
              <span class="gem-find-replace-token-where">${where}</span>
            </span>
            ${item.name === code ? '' : `<span class="gem-find-replace-token-code">${escapeHtml(code)}</span>`}
          </span>
        </label>
      `;
    }).join('');
  }

  async function refreshTokenList() {
    const state = readFormState();
    if (!state || panelMode !== 'tokens') return;
    const run = (tokenState.listRun += 1);
    const current = tokenState;
    const locales = getTickedLocales();
    const source = await backpack().readSource(locales);
    // A newer refresh is on its way, or the panel was reset.
    if (current !== tokenState || run !== tokenState.listRun) return;
    tokenState.found = source.ok
      ? backpack().listTokens(source, { locales, scopes: searchScopes(state), snippets: tokenState.snippets })
      : [];
    const present = new Set(tokenState.found.map((item) => item.key));
    tokenState.picked = new Set([...tokenState.picked].filter((key) => present.has(key)));
    renderTokenList(source.ok ? '' : source.error || 'Could not read the email.');
    syncActionButtonState();
  }

  function normalizeLocale(value) {
    return String(value || '').toLowerCase().replace(/_/g, '-').trim();
  }

  function languageLabel(locale) {
    const languages =
      typeof window.gemGetCampaignLanguages === 'function' ? window.gemGetCampaignLanguages() || [] : [];
    const entry = languages.find((item) => normalizeLocale(item.value) === normalizeLocale(locale));
    return entry?.label || locale;
  }

  function getTickedLocales() {
    const { locales, selected, currentOnly, ticked } = languageState;
    if (currentOnly || !ticked) return locales.filter((locale) => locale === selected);
    return locales.filter((locale) => ticked.has(locale));
  }

  function renderLanguages() {
    const els = getFormElements();
    if (!els?.languages) return;
    const { locales, selected, currentOnly } = languageState;
    els.languages.hidden = locales.length < 2;
    if (locales.length < 2) {
      els.languages.innerHTML = '';
      return;
    }

    const ticked = new Set(getTickedLocales());
    const disabled = currentOnly ? ' disabled' : '';
    const ordered = [...locales].sort((a, b) => (b === selected) - (a === selected));
    els.languages.innerHTML = `
      <legend class="gem-find-replace-label">Languages</legend>
      <label class="gem-find-replace-scope gem-find-replace-all-languages"><input type="checkbox" data-role="allLanguages"${disabled} /> All languages</label>
      ${ordered.map((locale) => `
        <label class="gem-find-replace-scope"><input type="checkbox" data-locale="${escapeHtml(locale)}"${ticked.has(locale) ? ' checked' : ''}${disabled} /> ${escapeHtml(languageLabel(locale))}${locale === selected ? ' (open)' : ''}</label>
      `).join('')}
      ${currentOnly ? '<div class="gem-find-replace-languages-note">Emarsys only saves the open language in Translate mode.</div>' : ''}
    `;
    syncAllLanguagesCheckbox();
  }

  function syncAllLanguagesCheckbox() {
    const all = getFormElements()?.languages?.querySelector('[data-role="allLanguages"]');
    if (!all) return;
    const count = getTickedLocales().length;
    all.checked = count === languageState.locales.length;
    all.indeterminate = count > 0 && !all.checked;
  }

  function onLanguageTickChange(event) {
    const input = event.target;
    const isAll = input.getAttribute('data-role') === 'allLanguages';
    const ticked = new Set(getTickedLocales());
    if (isAll) {
      languageState.locales.forEach((locale) => (input.checked ? ticked.add(locale) : ticked.delete(locale)));
    } else if (input.checked) {
      ticked.add(input.getAttribute('data-locale'));
    } else {
      ticked.delete(input.getAttribute('data-locale'));
    }
    languageState.ticked = ticked;
    if (isAll) {
      getFormElements().languages.querySelectorAll('[data-locale]').forEach((el) => {
        el.checked = input.checked;
      });
      // Remember the choice itself, including turning All languages back off.
      savePanelPrefs({ allLanguages: !!input.checked });
    } else if (getTickedLocales().length !== languageState.locales.length) {
      // Unticking one language means the next email should not start with every language.
      savePanelPrefs({ allLanguages: false });
    }
    syncAllLanguagesCheckbox();
  }

  async function refreshLanguages() {
    const info = await backpack().readLanguages();
    if (!info.ok) return info;
    const before = getTickedLocales().join();
    const signature = () => JSON.stringify([languageState.locales, languageState.selected, languageState.currentOnly]);
    const previous = signature();
    languageState.locales = info.locales;
    languageState.selected = info.selectedLocale;
    languageState.currentOnly = info.currentOnly;
    if (panelPrefs.allLanguages && !info.currentOnly && !languageState.ticked && info.locales.length) {
      languageState.ticked = new Set(info.locales);
    }
    if (signature() !== previous || !getFormElements()?.languages?.childElementCount) renderLanguages();
    if (getTickedLocales().join() !== before) {
      // Results on show belong to the languages that were ticked before.
      if (before) discardResults();
      syncActionButtonState();
      if (panelMode === 'tokens') refreshTokenList();
    }
    return info;
  }

  /** Re-read the languages when the open one changes while the panel is showing. */
  function watchOpenLanguage() {
    stopLanguageWatch?.();
    stopLanguageWatch = null;
    if (typeof gemDomWatchSubscribe !== 'function') return;
    let timer = null;
    stopLanguageWatch = gemDomWatchSubscribe(() => {
      if (timer || typeof window.gemGetSelectedLanguageValue !== 'function') return;
      const shown = window.gemGetSelectedLanguageValue();
      if (!shown || normalizeLocale(shown) === normalizeLocale(languageState.selected)) return;
      // The language menu can change a moment before the email does.
      timer = setTimeout(() => {
        timer = null;
        if (isFindReplaceActive()) refreshLanguages();
      }, 300);
    });
  }

  function syncUndoButton() {
    const els = getFormElements();
    if (!els?.undoBtn) return;
    els.undoBtn.hidden = !lastReplacement;
    if (lastReplacement) els.undoBtn.textContent = `Undo last replace (${lastReplacement.total})`;
  }

  function discardResults() {
    scanRun += 1;
    clearMatchResults();
    hideReplacePreview();
  }

  function resetFormState() {
    discardResults();
    languageState.ticked = null;
    renderLanguages();
    loadedPresetId = null;
    writeFormState(
      {
        find: '',
        replace: '',
        isRegex: false,
        matchCase: false,
        wholeWord: false,
        scopes: defaultScopes(),
      },
      null
    );
    savePanelPrefs({ scopes: defaultScopes() });
    clearStoredPanelState();

    const els = getFormElements();
    if (!els) return;
    tokenState.picked.clear();
    tokenState.choice = '';
    els.tokenFilter.value = '';
    els.tokenText.value = '';
    setReplaceWith('token');
    renderTokenChoices();
    refreshTokenList();
    syncActionButtonState();
  }

  function syncActionButtonState() {
    const els = getFormElements();
    if (!els) return;
    const state = readFormState();
    const byToken = panelMode === 'tokens';
    const hasFind = byToken ? tokenState.picked.size > 0 : String(state?.find || '').trim().length > 0;
    const scopes = state ? searchScopes(state) : {};
    const enabledScopes = Object.keys(SCOPE_LABELS).filter((key) => scopes[key]);
    const hasScope = enabledScopes.length > 0;
    // Before the email has loaded there is nothing to tick; searching then explains why.
    const hasLanguage = !languageState.locales.length || getTickedLocales().length > 0;
    const disabled = !hasFind || !hasScope || !hasLanguage;
    if (els.applyBtn) els.applyBtn.disabled = disabled || (byToken && !readTokenReplacement());
    if (els.findMatchesBtn) els.findMatchesBtn.disabled = disabled;
  }

  function clearMatchResults() {
    const els = getFormElements();
    if (!els?.matchResults) return;
    els.matchResults.innerHTML = '';
    els.matchResults.hidden = true;
    lastMatchResults = null;
  }

  function hideReplacePreview() {
    pendingReplacePlan = null;
    const els = getFormElements();
    if (!els?.replacePreview) return;
    els.replacePreview.hidden = true;
    if (els.replacePreviewList) els.replacePreviewList.innerHTML = '';
    if (els.applyBtn) els.applyBtn.hidden = false;
  }

  function formatMatchCount(count) {
    const n = Number(count) || 0;
    return `${n} match${n === 1 ? '' : 'es'}`;
  }

  function renderSnippetHtml(snippet) {
    if (!snippet) return '';
    return `${escapeHtml(snippet.before)}<mark class="gem-find-replace-highlight">${escapeHtml(snippet.match)}</mark>${escapeHtml(snippet.after)}`;
  }

  function renderLanguageCounts(languageCounts) {
    if (!Array.isArray(languageCounts) || languageCounts.length < 2) return '';
    return languageCounts
      .map((row) => `<div class="gem-find-replace-match-results-scope">${escapeHtml(row.label)}: ${formatMatchCount(row.count)}.</div>`)
      .join('');
  }

  function renderMatchResults(result) {
    const els = getFormElements();
    if (!els?.matchResults || !result) return;

    const scopes = normalizeScopes(result.scopes);
    const counts = result.counts || {};
    const enabledKeys = Object.keys(SCOPE_LABELS).filter((key) => scopes[key]);
    const total = enabledKeys.reduce((sum, key) => sum + (counts[key] || 0), 0);

    let html = `<div class="gem-find-replace-match-results-total">Found ${total} total match${total === 1 ? '' : 'es'}.</div>`;

    if (enabledKeys.length > 1) {
      enabledKeys.forEach((key) => {
        html += `<div class="gem-find-replace-match-results-scope">Found ${formatMatchCount(counts[key])} in ${SCOPE_LABELS[key]}.</div>`;
      });
    }
    html += renderLanguageCounts(result.languageCounts);

    const locations = Array.isArray(result.locations) ? result.locations : [];
    if (locations.length) {
      html += '<div class="gem-find-replace-match-locations">';
      locations.forEach((loc) => {
        html += `
          <div class="gem-find-replace-match-location">
            <div class="gem-find-replace-match-location-context">${escapeHtml(loc.context || 'Match')}</div>
            <div class="gem-find-replace-match-location-snippet">${renderSnippetHtml(loc.snippet)}</div>
          </div>
        `;
      });
      if (result.hiddenLocationCount > 0) {
        html += `<div class="gem-find-replace-match-location-more">…and ${result.hiddenLocationCount} more.</div>`;
      }
      html += '</div>';
    }

    els.matchResults.innerHTML = html;
    els.matchResults.hidden = false;
    lastMatchResults = {
      counts: { ...counts },
      languageCounts: result.languageCounts || [],
      locations: locations.slice(0, MAX_DISPLAY_LOCATIONS),
      hiddenLocationCount: result.hiddenLocationCount || 0,
      scopes,
    };
  }

  function buildMatcherFromState(state) {
    const findTrimmed = state.find.trim();
    if (!findTrimmed) return null;
    return dom().buildMatcher({
      findText: findTrimmed,
      isRegex: state.isRegex,
      matchCase: state.matchCase,
      wholeWord: state.wholeWord && !state.isRegex,
    });
  }

  function getSubjectLineText(subjectInput) {
    const vceCm = subjectInput.querySelector('vce-codemirror');
    const cmEl = vceCm ? vceCm.querySelector('.CodeMirror') : null;
    const cmInstance =
      (typeof window.gemResolveCodeMirrorInstance === 'function'
        ? window.gemResolveCodeMirrorInstance(cmEl, vceCm, null)
        : null) ||
      cmEl?.CodeMirror ||
      null;

    if (cmInstance && typeof cmInstance.getValue === 'function') {
      return cmInstance.getValue();
    }
    if (cmEl) {
      const pre = cmEl.querySelector('pre.CodeMirror-line');
      return pre ? pre.textContent || '' : '';
    }
    return '';
  }

  function setSubjectLineContent(subjectInput, text) {
    const vceCm = subjectInput.querySelector('vce-codemirror');
    const cmEl = vceCm ? vceCm.querySelector('.CodeMirror') : null;
    const cmInstance =
      (typeof window.gemResolveCodeMirrorInstance === 'function'
        ? window.gemResolveCodeMirrorInstance(cmEl, vceCm, null)
        : null) ||
      cmEl?.CodeMirror ||
      null;

    if (vceCm) {
      try {
        vceCm.setAttribute('html', text);
      } catch (_) {}
    }

    const htmlEditor = vceCm ? vceCm.closest('vce-html-editor') : null;
    if (htmlEditor) {
      try {
        htmlEditor.setAttribute('html', text);
      } catch (_) {}
    }

    if (cmInstance && typeof cmInstance.setValue === 'function') {
      cmInstance.setValue(text);
      try {
        cmInstance.focus();
        cmInstance.display?.input?.blur?.();
      } catch (_) {}
      return true;
    }

    const textarea = cmEl?.querySelector('textarea');
    if (textarea) {
      textarea.value = text;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    const pre = cmEl?.querySelector('pre.CodeMirror-line');
    if (pre) {
      pre.textContent = text;
      return true;
    }

    return false;
  }

  /** What to look for and what to put there, or null when the form isn't complete. */
  function readSearch(state, replacing) {
    if (panelMode === 'tokens') {
      const replacement = replacing ? readTokenReplacement() : undefined;
      if (!tokenState.picked.size || replacement === null) return null;
      return {
        tokens: { keys: new Set(tokenState.picked), snippets: tokenState.snippets },
        replacement,
      };
    }

    const matcher = buildMatcherFromState(state);
    if (!matcher) return null;
    if (matcher.error) {
      showToast(matcher.error, 'error');
      return null;
    }
    // $1 and $& only mean something with a regular expression; otherwise "$15" is a price.
    const text = state.isRegex ? state.replace : state.replace.replace(/\$/g, '$$$$');
    return { matcher, replacement: replacing ? text : undefined };
  }

  /** Search the live campaign data. Returns null when there is nothing to show. */
  async function runScan({ replacing }) {
    discardResults();
    const languages = await refreshLanguages();
    const run = scanRun;
    const state = readFormState();
    const search = state && readSearch(state, replacing);
    if (!search) return null;

    const locales = getTickedLocales();
    if (languages.ok && !locales.length) return null;
    // A snippet can insert a personalization token, which is fetched from Emarsys.
    if (search.replacement?.snippet) {
      tokenState.persTokens = (await window.gemEnsurePersonalizationTokensLoaded?.()) || tokenState.persTokens;
    }
    const source = languages.ok ? await backpack().readSource(locales) : languages;
    if (!source.ok) {
      showToast(source.error || 'Could not read the email.', 'error', 4000);
      return null;
    }
    // The form or the open language changed while the email was being read.
    if (run !== scanRun) return null;

    const scopes = searchScopes(state);
    let plan;
    try {
      plan = backpack().buildPlan(source, { ...search, locales, scopes, labelFor: languageLabel });
    } catch (err) {
      showToast(err.message, 'error', 4000);
      return null;
    }
    const listed = replacing ? plan.changes : plan.locations;
    const listedTotal = replacing ? plan.changes.length : plan.total;
    frLog('scan', { replacing, locales, counts: plan.counts, edits: plan.edits.length });
    return {
      ...plan,
      campaignId: source.campaignId,
      scopes,
      locations: plan.locations.slice(0, MAX_DISPLAY_LOCATIONS),
      changes: plan.changes.slice(0, MAX_DISPLAY_LOCATIONS),
      hiddenLocationCount: Math.max(0, listedTotal - Math.min(listed.length, MAX_DISPLAY_LOCATIONS)),
    };
  }

  async function findMatches() {
    const result = await runScan({ replacing: false });
    if (!result) return;
    renderMatchResults(result);
    persistPanelState();
  }

  function showReplacePreview(plan) {
    const els = getFormElements();
    if (!els?.replacePreview || !els.replacePreviewList) return;

    const total = plan.total || 0;
    if (total <= 0) {
      showToast('No matches to replace.', 'info', 2500);
      return;
    }
    if (!plan.edits.length) {
      showToast('The replacement is the same as what was found.', 'info');
      return;
    }

    pendingReplacePlan = plan;

    let html = `<div class="gem-find-replace-replace-preview-summary">Review ${total} replacement${total === 1 ? '' : 's'} before applying.</div>`;

    const enabledKeys = Object.keys(SCOPE_LABELS).filter((key) => plan.scopes[key]);
    if (enabledKeys.length > 1) {
      enabledKeys.forEach((key) => {
        html += `<div class="gem-find-replace-match-results-scope">${formatMatchCount(plan.counts[key])} in ${SCOPE_LABELS[key]}.</div>`;
      });
    }
    html += renderLanguageCounts(plan.languageCounts);

    plan.changes.forEach((change) => {
      html += `
        <div class="gem-find-replace-replace-preview-item">
          <div class="gem-find-replace-match-location-context">${escapeHtml(change.context || 'Change')}</div>
          <div class="gem-find-replace-replace-preview-before">${escapeHtml(change.before)}</div>
          <div class="gem-find-replace-replace-preview-arrow">→</div>
          <div class="gem-find-replace-replace-preview-after">${escapeHtml(change.after)}</div>
        </div>
      `;
    });

    if (plan.hiddenLocationCount > 0) {
      html += `<div class="gem-find-replace-match-location-more">…and ${plan.hiddenLocationCount} more change${plan.hiddenLocationCount === 1 ? '' : 's'}.</div>`;
    }

    els.replacePreviewList.innerHTML = html;
    els.replacePreview.hidden = false;
    if (els.applyBtn) els.applyBtn.hidden = true;
    if (els.confirmReplaceBtn) {
      els.confirmReplaceBtn.textContent = `Replace ${total} occurrence${total === 1 ? '' : 's'}`;
    }
  }

  async function prepareFindReplace() {
    const plan = await runScan({ replacing: true });
    if (plan) showReplacePreview(plan);
  }

  async function confirmFindReplace() {
    const plan = pendingReplacePlan;
    if (!plan) return;
    pendingReplacePlan = null;

    // Commits any text edit still open; if it touched a planned field, the apply reports it.
    if (typeof flushActiveBlockEditors === 'function') await flushActiveBlockEditors();
    const result = await backpack().applyChanges(plan.edits, { campaignId: plan.campaignId });
    frLog('apply', { ok: result.ok, error: result.error, kept: result.kept?.length });

    if (result.kept?.length) {
      lastReplacement = {
        campaignId: plan.campaignId,
        edits: result.kept,
        total: result.ok ? plan.total : result.kept.length,
      };
      syncUndoButton();
    }
    discardResults();
    refreshTokenList();
    if (result.ok && panelMode === 'tokens' && tokenState.replaceWith === 'token') {
      rememberLastUsedToken();
      renderTokenChoices();
    }

    if (!result.ok) {
      showToast(result.error || 'Could not replace the text.', 'error', 4000);
      if (result.stale) await prepareFindReplace();
      return;
    }
    const changedLanguages = new Set(plan.edits.map((edit) => edit.locale)).size;
    showToast(
      `Replaced ${plan.total} occurrence${plan.total === 1 ? '' : 's'}${changedLanguages > 1 ? ` in ${changedLanguages} languages` : ''}.`,
      'success'
    );
    persistPanelState();
  }

  async function undoLastReplace() {
    const last = lastReplacement;
    if (!last) return;
    lastReplacement = null;
    syncUndoButton();

    if (typeof flushActiveBlockEditors === 'function') await flushActiveBlockEditors();
    const result = await backpack().applyChanges(
      last.edits.map((edit) => ({ ...edit, stored: edit.after, after: edit.before })),
      { campaignId: last.campaignId, skipStale: true }
    );
    if (!result.ok) {
      lastReplacement = last;
      syncUndoButton();
      showToast(result.error || 'Could not undo the replacement.', 'error', 4000);
      return;
    }
    discardResults();
    refreshTokenList();
    if (result.skipped) {
      showToast(
        `Undone, except ${result.skipped} field${result.skipped === 1 ? '' : 's'} edited since.`,
        'warn',
        4000
      );
    } else {
      showToast('Replacement undone.', 'success');
    }
  }

  function loadPresetsFromStorage(callback) {
    if (!chrome?.storage?.sync) {
      savedPresets = [];
      if (callback) callback(savedPresets);
      return;
    }
    chrome.storage.sync.get({ [STORAGE_KEY]: { version: 1, items: [] } }, (res) => {
      const normalized = normalizePresetState(res[STORAGE_KEY]);
      savedPresets = normalized.items;
      if (callback) callback(savedPresets);
    });
  }

  function persistPresets(callback) {
    const payload = { version: 1, items: savedPresets };
    if (!chrome?.storage?.sync) {
      if (callback) callback();
      return;
    }
    chrome.storage.sync.set({ [STORAGE_KEY]: payload }, () => {
      if (callback) callback();
    });
  }

  function deletePreset(presetId) {
    const idx = savedPresets.findIndex((item) => item.id === presetId);
    if (idx < 0) return;
    savedPresets.splice(idx, 1);
    if (loadedPresetId === presetId) loadedPresetId = null;
    persistPresets(() => {
      renderSavedPresetsList();
      persistPanelState();
    });
  }

  function renderSavedPresetsList() {
    const els = getFormElements();
    if (!els || !els.savedList) return;

    if (!savedPresets.length) {
      els.savedList.innerHTML = '<div class="gem-find-replace-saved-empty">No saved find and replace presets yet.</div>';
      return;
    }

    els.savedList.innerHTML = savedPresets
      .map((preset) => {
        const activeClass =
          loadedPresetId && preset.id === loadedPresetId ? ' gem-find-replace-saved-item--active' : '';
        const regexBadge = preset.isRegex ? '<span class="gem-find-replace-saved-regex">.*</span>' : '';
        const caseBadge = preset.matchCase ? '<span class="gem-find-replace-saved-regex">Aa</span>' : '';
        const wordBadge = preset.wholeWord ? '<span class="gem-find-replace-saved-regex">ab</span>' : '';
        const findLabel = escapeHtml(preset.find);
        const replaceLabel = escapeHtml(preset.replace || '(empty)');
        return `
          <div class="gem-find-replace-saved-row">
            <button type="button" class="gem-find-replace-saved-item${activeClass}" data-preset-id="${escapeHtml(preset.id)}">
              <span class="gem-find-replace-saved-item-text">${findLabel} → ${replaceLabel}${regexBadge}${caseBadge}${wordBadge}</span>
            </button>
            <button type="button" class="gem-find-replace-saved-delete" data-delete-preset-id="${escapeHtml(preset.id)}" title="Delete preset" aria-label="Delete preset">×</button>
          </div>
        `;
      })
      .join('');
  }

  function saveCurrentPreset() {
    const state = readFormState();
    if (!state) return;
    const findTrimmed = state.find.trim();
    if (!findTrimmed) {
      window.gemShowToast && window.gemShowToast('Enter text to find before saving.', { type: 'warn', duration: 2500 });
      return;
    }

    const preset = {
      id: loadedPresetId || generatePresetId(),
      find: findTrimmed,
      replace: state.replace,
      isRegex: state.isRegex,
      matchCase: state.matchCase,
      wholeWord: state.wholeWord,
      scopes: normalizeScopes(state.scopes),
    };

    const idx = savedPresets.findIndex((item) => item.id === preset.id);
    if (idx >= 0) savedPresets[idx] = preset;
    else savedPresets.push(preset);

    loadedPresetId = preset.id;
    persistPresets(() => {
      renderSavedPresetsList();
      persistPanelState();
      window.gemShowToast && window.gemShowToast('Find and replace preset saved.', { type: 'success', duration: 2200 });
    });
  }

  function bindPanelHandlers() {
    const els = getFormElements();
    if (!els || panelHandlersBound) return;
    panelHandlersBound = true;

    const onFormChange = () => {
      discardResults();
      syncActionButtonState();
      persistPanelStateDebounced();
    };

    els.findInput.addEventListener('input', onFormChange);
    els.replaceInput.addEventListener('input', onFormChange);

    els.scopeInputs.forEach((input) => {
      input.addEventListener('change', () => {
        rememberSearchScopes();
        onFormChange();
        refreshTokenList();
      });
    });

    els.panel.querySelectorAll('[data-mode]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.mode !== panelMode) setPanelMode(button.dataset.mode);
      });
    });
    els.panel.querySelectorAll('[data-replace-with]').forEach((button) => {
      button.addEventListener('click', () => {
        setReplaceWith(button.dataset.replaceWith);
        onFormChange();
      });
    });
    els.panel.querySelector('[data-role="refreshTokens"]').addEventListener('click', () => {
      discardResults();
      refreshTokenList();
    });
    els.tokenList.addEventListener('change', (event) => {
      const item = tokenState.found[Number(event.target.dataset.tokenIndex)];
      if (!item) return;
      if (event.target.checked) tokenState.picked.add(item.key);
      else tokenState.picked.delete(item.key);
      onFormChange();
    });
    els.tokenFilter.addEventListener('input', renderTokenChoices);
    els.tokenChoice.addEventListener('change', () => {
      tokenState.choice = els.tokenChoice.value;
      rememberLastUsedToken();
      renderTokenChoices();
      onFormChange();
    });
    els.tokenText.addEventListener('input', onFormChange);

    els.languages.addEventListener('change', (event) => {
      onLanguageTickChange(event);
      onFormChange();
      refreshTokenList();
    });

    els.regexToggle.addEventListener('click', () => {
      const nowActive = !els.regexToggle.classList.contains('gem-find-replace-option-toggle--active');
      setOptionToggleState(els.regexToggle, nowActive);
      syncWholeWordState();
      onFormChange();
    });

    els.matchCaseToggle.addEventListener('click', () => {
      const nowActive = !els.matchCaseToggle.classList.contains('gem-find-replace-option-toggle--active');
      setOptionToggleState(els.matchCaseToggle, nowActive);
      onFormChange();
    });

    els.wholeWordToggle.addEventListener('click', () => {
      if (els.wholeWordToggle.disabled) return;
      const nowActive = !els.wholeWordToggle.classList.contains('gem-find-replace-option-toggle--active');
      setOptionToggleState(els.wholeWordToggle, nowActive);
      onFormChange();
    });

    els.findMatchesBtn.addEventListener('click', findMatches);
    els.applyBtn.addEventListener('click', prepareFindReplace);
    els.confirmReplaceBtn.addEventListener('click', confirmFindReplace);
    els.cancelReplaceBtn.addEventListener('click', hideReplacePreview);
    els.undoBtn.addEventListener('click', undoLastReplace);
    els.saveBtn.addEventListener('click', saveCurrentPreset);
    els.clearBtn.addEventListener('click', resetFormState);

    els.savedList.addEventListener('click', (event) => {
      const deleteBtn = event.target.closest('[data-delete-preset-id]');
      if (deleteBtn) {
        event.preventDefault();
        event.stopPropagation();
        deletePreset(deleteBtn.getAttribute('data-delete-preset-id'));
        return;
      }

      const btn = event.target.closest('[data-preset-id]');
      if (!btn) return;
      const id = btn.getAttribute('data-preset-id');
      const preset = savedPresets.find((item) => item.id === id);
      if (!preset) return;
      writeFormState(preset, preset.id);
      discardResults();
      persistPanelState();
    });
  }

  function activateFindReplacePanel() {
    const navContent = document.querySelector('.e-verticalnav__content');
    const navItem = document.querySelector(`#${TAB_ID} e-verticalnav-item`);
    if (!navContent || !navItem) return;

    if (typeof window.gemDeactivateMagicFillPanel === 'function' && window.gemIsMagicFillActive?.()) {
      window.gemDeactivateMagicFillPanel();
    }
    if (typeof window.gemDeactivateBlockTargetingPanel === 'function' && window.gemIsBlockTargetingActive?.()) {
      window.gemDeactivateBlockTargetingPanel();
    }

    navItem.setAttribute('status', 'active');
    const navItemDiv = navItem.querySelector('.e-verticalnavitem');
    if (navItemDiv) navItemDiv.classList.add('e-verticalnavitem-active');

    hideNonRouterOutletChildren(navContent);

    const existing = navContent.querySelector(PANEL_TAG);
    if (existing) existing.remove();

    navContent.insertAdjacentHTML('afterbegin', createFindReplacePanelHTML());
    panelHandlersBound = false;
    bindPanelHandlers();
    languageState = { locales: [], selected: null, currentOnly: false, ticked: null };
    panelMode = 'text';
    tokenState = emptyTokenState();
    syncUndoButton();
    watchOpenLanguage();

    loadPanelPrefs(() => {
      if (!isFindReplaceActive()) return;
      if (panelPrefs.scopes) writeFormState({ ...readFormState(), scopes: panelPrefs.scopes });
      if (panelPrefs.mode === 'tokens') setPanelMode('tokens');
      refreshLanguages();
      loadPresetsFromStorage(() => {
        restorePanelStateFromStorage();
        if (panelPrefs.scopes) writeFormState({ ...readFormState(), scopes: panelPrefs.scopes }, loadedPresetId);
        renderSavedPresetsList();
        syncWholeWordState();
        requestAnimationFrame(() => {
          const els = getFormElements();
          if (panelMode === 'text') els?.findInput?.focus();
        });
      });
    });
  }

  function deactivateFindReplacePanel() {
    persistPanelState();
    stopLanguageWatch?.();
    stopLanguageWatch = null;

    const navItem = document.querySelector(`#${TAB_ID} e-verticalnav-item`);
    if (navItem) {
      navItem.removeAttribute('status');
      const navItemDiv = navItem.querySelector('.e-verticalnavitem');
      if (navItemDiv) navItemDiv.classList.remove('e-verticalnavitem-active');
    }

    const panel = document.querySelector(PANEL_TAG);
    if (panel) panel.remove();

    const navContent = document.querySelector('.e-verticalnav__content');
    if (navContent) restoreHiddenNavChildren(navContent);

    panelHandlersBound = false;
    pendingReplacePlan = null;
  }

  function handleFindReplaceTabClick(event) {
    event.preventDefault();
    activateFindReplacePanel();
  }

  function setupGlobalTabClickHandler() {
    if (globalTabHandlerBound) return;
    const verticalNav = document.querySelector('e-verticalnav-menu');
    if (!verticalNav) return;

    globalTabHandlerBound = true;
    verticalNav.addEventListener('click', (event) => {
      const clickedTab = event.target.closest('cb-vertical-tab');
      if (!clickedTab) return;
      if (clickedTab.id === TAB_ID) return;
      if (isFindReplaceActive()) deactivateFindReplacePanel();
    });
  }

  function addFindReplaceTab() {
    const snippetsTab = document.querySelector('#gem-snippets-tab');
    if (!snippetsTab) return false;

    let tab = document.querySelector(`#${TAB_ID}`);
    if (tab) {
      if (snippetsTab.nextElementSibling !== tab) {
        snippetsTab.insertAdjacentElement('afterend', tab);
      }
      return true;
    }

    snippetsTab.insertAdjacentHTML('afterend', createFindReplaceTabHTML());
    tab = document.querySelector(`#${TAB_ID}`);
    if (!tab) return false;

    const navItem = tab.querySelector('e-verticalnav-item');
    if (navItem) navItem.addEventListener('click', handleFindReplaceTabClick);
    setupGlobalTabClickHandler();
    return true;
  }

  function waitForVerticalNav() {
    if (addFindReplaceTab()) return;
    if (typeof gemDomWatchSubscribe === 'function') {
      const unsub = gemDomWatchSubscribe(() => {
        if (addFindReplaceTab()) unsub();
      });
    } else {
      const observer = new MutationObserver(() => {
        if (addFindReplaceTab()) observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  function initFindReplacePanel() {
    if (!window.gemFindReplaceDom || !window.gemFindReplaceBackpack) {
      console.warn('[Gem] find-replace-panel.js requires find-replace-dom-utils.js and find-replace-backpack.js');
    }

    waitForVerticalNav();

    window.addEventListener('pagehide', () => {
      if (isFindReplaceActive()) persistPanelState();
    });

    if (chrome?.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync' || !changes[STORAGE_KEY]) return;
        savedPresets = normalizePresetState(changes[STORAGE_KEY].newValue).items;
        if (isFindReplaceActive()) renderSavedPresetsList();
      });
    }
  }

  window.gemDeactivateFindReplacePanel = deactivateFindReplacePanel;
  window.gemActivateFindReplacePanel = activateFindReplacePanel;
  window.gemIsFindReplaceActive = isFindReplaceActive;
  // Shared with magic-fill-panel.js so it doesn't need to re-implement the
  // CodeMirror-aware subject-line read/write logic.
  window.gemFindReplaceSubjectField = {
    getSubjectLineInput: () => document.querySelector('cb-personalizable-input-with-context#subject-line-input'),
    getText: getSubjectLineText,
    setText: setSubjectLineContent,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFindReplacePanel);
  } else {
    initFindReplacePanel();
  }
})();
