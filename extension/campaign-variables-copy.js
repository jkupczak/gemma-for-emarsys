// campaign-variables-copy.js — Style Settings variable copy / paste (session storage)
(function () {
  'use strict';

  if (window.__gemCampaignVariablesCopyInstalled) return;
  window.__gemCampaignVariablesCopyInstalled = true;

  const PANEL_SELECTOR = 'cb-campaign-variables';
  const EDITOR_SELECTOR = 'vce-variables-editor';
  const ROW_SELECTOR = '.variable-editor-row';
  const ROW_MARK_CLASS = 'gem-campaign-var-row';
  const ROW_READY_ATTR = 'data-gem-var-row-ready';
  const OVERFLOW_BTN_CLASS = 'gem-campaign-var-overflow';
  const MENU_CLASS = 'gem-campaign-var-menu';
  const MENU_DIVIDER_CLASS = 'gem-campaign-var-menu-divider';
  const PASTE_BTN_ID = 'gem-campaign-var-paste-btn';
  const UNDO_BTN_ID = 'gem-campaign-var-undo-btn';
  const PASTE_CLUSTER_CLASS = 'gem-campaign-var-paste-cluster';
  const PASTE_ROW_CLASS = 'gem-campaign-var-paste-row';
  const PASTE_HINT_CLASS = 'gem-campaign-var-paste-hint';
  const PASTE_HINT_NAME_CLASS = 'gem-campaign-var-paste-hint-name';
  const PASTE_HINT_LANG_CLASS = 'gem-campaign-var-paste-hint-langs';
  const SESSION_KEY = 'gemVariableCopy';
  const UNDO_SESSION_KEY = 'gemVariableUndo';
  const GEM_STYLE_SETTINGS_VARIABLE_TOOLS_KEY = 'gemStyleSettingsVariableToolsEnabled';

  const COPY_REQUEST = 'gem-campaign-variable-copy-request';
  const COPY_RESPONSE = 'gem-campaign-variable-copy-response';
  const PASTE_REQUEST = 'gem-campaign-variable-paste-request';
  const PASTE_RESPONSE = 'gem-campaign-variable-paste-response';
  const DUPLICATE_REQUEST = 'gem-campaign-variable-duplicate-request';
  const DUPLICATE_RESPONSE = 'gem-campaign-variable-duplicate-response';
  const UNDO_REQUEST = 'gem-campaign-variable-undo-request';
  const UNDO_RESPONSE = 'gem-campaign-variable-undo-response';
  const VARIABLE_META_REQUEST = 'gem-campaign-variable-meta-request';
  const VARIABLE_META_RESPONSE = 'gem-campaign-variable-meta-response';

  const COMPARE_MODAL_ID = 'gem-campaign-var-compare-modal';

  let openMenu = null;
  let compareModalEscapeUnsub = null;
  let openMenuAnchor = null;
  let pasteEnsureChain = Promise.resolve();
  let scanFlushQueued = false;
  let tabActivePasteTimer = 0;
  const ROW_MENU_OPEN_CLASS = 'gem-campaign-var-row-menu-open';
  const PANEL_STYLE_ID = 'gem-campaign-var-copy-panel-style-v6';
  /** @type {Set<Element>} */
  let pendingScanPanels = new Set();
  let toolsEnabled = true;
  let booted = false;
  let domWatchUnsub = null;

  function gcv() {
    return window.gemCampaignVariablesEditor || null;
  }

  function panelQueryRoot(panel) {
    const api = gcv();
    if (api) return api.panelQueryRoot(panel);
    return panel && panel.shadowRoot ? panel.shadowRoot : panel;
  }

  function findCampaignVariablesPanelFromNode(node) {
    const api = gcv();
    if (api) return api.findCampaignPanelFromNode(node);
    if (!node) return null;
    const rootNode = typeof node.getRootNode === 'function' ? node.getRootNode() : document;
    const host = rootNode && rootNode.host;
    if (host && host.matches && host.matches(PANEL_SELECTOR)) return host;
    return node.closest ? node.closest(PANEL_SELECTOR) : null;
  }

  function findVariablesRowFromTarget(target) {
    const api = gcv();
    if (api) return api.findVariablesRowFromTarget(target);
    if (!target || !target.closest) return null;
    const row = target.closest(ROW_SELECTOR);
    if (!row || !row.closest(EDITOR_SELECTOR)) return null;
    if (row.closest('cb-block-level-variable')) return null;
    if (!findCampaignVariablesPanelFromNode(row)) return null;
    return row;
  }

  function isCampaignEditable() {
    const api = gcv();
    if (api) return api.isCampaignEmailEditable();
    return true;
  }

  function styleSettingsPanelVisible() {
    const api = gcv();
    return api ? api.isCampaignStyleSettingsPanelVisible() : true;
  }

  function inferCopyMode(stored) {
    if (!stored) return 'single';
    if (stored.copyMode === 'single' || stored.copyMode === 'all') return stored.copyMode;
    const n = Object.keys(stored.byLocale || {}).length;
    return n > 1 ? 'all' : 'single';
  }

  function findVariableRowByName(variableName) {
    const name = String(variableName || '').trim();
    if (!name) return null;
    let found = null;
    const visit = (panel, root) => {
      if (found || !root || !root.querySelectorAll) return;
      root.querySelectorAll(ROW_SELECTOR).forEach((row) => {
        if (found) return;
        if (getVariableNameFromRow(row) === name) found = row;
      });
    };
    const api = gcv();
    if (api) api.forEachCampaignVariablesPanel(visit);
    else document.querySelectorAll(PANEL_SELECTOR).forEach((panel) => visit(panel, panelQueryRoot(panel)));
    return found;
  }

  function storedDisplayName(stored) {
    if (!stored) return '';
    const saved = String(stored.variableLabel || stored.displayLabel || '').trim();
    if (saved) return saved;
    const row = findVariableRowByName(stored.variableName);
    if (row) {
      const fromRow = getVariableLabelFromRow(row);
      if (fromRow) return fromRow;
    }
    return String(stored.variableName || '').trim();
  }

  function isHexColor(value) {
    const raw = String(value == null ? '' : value).trim();
    return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(raw);
  }

  function toast(message, type) {
    if (!message || typeof window.gemShowToast !== 'function') return;
    window.gemShowToast(message, { type: type || 'success', duration: type === 'error' ? 4500 : 2500 });
  }

  function getLanguageCount() {
    if (typeof window.gemGetCampaignLanguages !== 'function') return 0;
    const langs = window.gemGetCampaignLanguages();
    return Array.isArray(langs) ? langs.length : 0;
  }

  function localeLabel(localeKey) {
    const key = String(localeKey || '').trim();
    if (!key) return '';
    if (typeof window.gemGetCampaignLanguages === 'function') {
      const match = window.gemGetCampaignLanguages().find((entry) => entry && entry.value === key);
      if (match && match.label) return String(match.label);
    }
    return key;
  }

  const OVERFLOW_SLOT_WIDTH_PX = 22;

  function panelOverflowStyleText() {
    return [
      `${EDITOR_SELECTOR} ${ROW_SELECTOR} > .e-grid:nth-of-type(2){padding-left:${OVERFLOW_SLOT_WIDTH_PX}px;box-sizing:border-box;}`,
      `${EDITOR_SELECTOR} ${ROW_SELECTOR}.${ROW_MARK_CLASS} > .e-grid:nth-of-type(2){position:relative;}`,
      `.${ROW_MARK_CLASS} .gem-campaign-var-overflow-slot{position:absolute;left:0;top:6px;z-index:2;`,
      `width:${OVERFLOW_SLOT_WIDTH_PX}px;height:22px;display:flex;align-items:center;justify-content:center;`,
      'pointer-events:auto;}',
      `.${ROW_MARK_CLASS} .gem-campaign-var-overflow-slot .${OVERFLOW_BTN_CLASS}{flex:0 0 auto;`,
      'opacity:1;visibility:visible;width:22px;height:22px;padding:0;border:0;border-radius:4px;',
      'background:transparent;cursor:pointer;font-size:16px;line-height:1;',
      'color:var(--token-font-muted,#6b7280);}',
      `.${ROW_MARK_CLASS}:hover .gem-campaign-var-overflow-slot .${OVERFLOW_BTN_CLASS},`,
      `.${ROW_MARK_CLASS}:focus-within .gem-campaign-var-overflow-slot .${OVERFLOW_BTN_CLASS},`,
      `.${ROW_MARK_CLASS}.${ROW_MENU_OPEN_CLASS} .gem-campaign-var-overflow-slot .${OVERFLOW_BTN_CLASS}{`,
      'opacity:1;visibility:visible;}',
      `.${ROW_MARK_CLASS}:not(:hover):not(:focus-within):not(.${ROW_MENU_OPEN_CLASS}) .gem-campaign-var-overflow-slot .${OVERFLOW_BTN_CLASS}{`,
      'opacity:0;visibility:hidden;}',
      `.${ROW_MARK_CLASS} .gem-campaign-var-overflow-slot .${OVERFLOW_BTN_CLASS}:hover,`,
      `.${ROW_MARK_CLASS}:focus-within .gem-campaign-var-overflow-slot .${OVERFLOW_BTN_CLASS}:hover{`,
      'background:var(--token-background-strong,rgba(0,0,0,.06));}',
      `.${PASTE_ROW_CLASS}{display:flex;align-items:center;padding:8px 12px 10px;box-sizing:border-box;`,
      'border-bottom:1px solid var(--token-border-default,rgba(0,0,0,.08));}',
      `.gem-campaign-var-paste-cluster{box-shadow:0 0 0 1px var(--token-border-default);border-radius:9px;padding:2px;`,
      'display:inline-flex;align-items:stretch;gap:0;max-width:100%;width:max-content;}',
      `.gem-campaign-var-paste-cluster .gem-campaign-var-paste-hint{display:flex;flex-direction:column;justify-content:center;`,
      'gap: 0;font-size: 11px;padding: 0 10px;line-height:1.3;color:var(--token-font-muted,#6b7280);',
      'min-width:0;flex:1 1 auto;}',
      `.gem-campaign-var-paste-cluster .${PASTE_HINT_NAME_CLASS}{font-weight:600;color:var(--token-font-default,#1f2937);`,
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      `.gem-campaign-var-paste-cluster .${PASTE_HINT_LANG_CLASS}{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}`,
      `.gem-campaign-var-paste-cluster .gem-campaign-var-paste-btn{margin:0;flex:0 0 auto;align-self:stretch;`,
      'border-radius:7px;white-space:nowrap;}',
      `.gem-campaign-var-paste-cluster .gem-campaign-var-undo-btn{margin:0 0 0 2px;flex:0 0 auto;align-self:stretch;`,
      'border-radius:7px;white-space:nowrap;}',
    ].join('');
  }

  function ensureDocumentStyles() {
    if (document.getElementById('gem-campaign-var-copy-style')) return;
    const style = document.createElement('style');
    style.id = 'gem-campaign-var-copy-style';
    style.textContent = [
      `.gem-campaign-var-compare-meta{font-size:12px;color:var(--token-font-muted,#6b7280);margin:0 0 12px 0;}`,
      `.gem-campaign-var-compare-table{width:100%;border-collapse:collapse;font-size:13px;}`,
      `.gem-campaign-var-compare-table th,.gem-campaign-var-compare-table td{padding:8px 10px;text-align:left;`,
      'border-bottom:1px solid var(--token-box-default-border,rgba(0,0,0,.12));vertical-align:top;}',
      `.gem-campaign-var-compare-table th{font-weight:600;color:var(--token-font-muted,#6b7280);}`,
      `.gem-campaign-var-compare-value{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;`,
      'word-break:break-word;white-space:pre-wrap;}',
      `.gem-campaign-var-compare-swatch{display:inline-block;width:14px;height:14px;border-radius:3px;`,
      'border:1px solid rgba(0,0,0,.18);vertical-align:-2px;margin-right:6px;}',
      `.gem-campaign-var-compare-default-badge{font-size:11px;font-weight:500;color:var(--token-font-muted,#6b7280);`,
      'margin-left:8px;white-space:nowrap;}',
      `.${MENU_CLASS}{position:fixed;z-index:2147483647;min-width:196px;padding:4px;display:flex;flex-direction:column;`,
      'border:1px solid var(--token-box-default-border,rgba(0,0,0,.16));border-radius:8px;',
      'background:var(--token-box-default-background,#fff);box-shadow:0 8px 20px rgba(0,0,0,.16);}',
      `.${MENU_CLASS} button{border:0;background:transparent;text-align:left;font:13px/1.3 inherit;`,
      'padding:8px 10px;border-radius:6px;cursor:pointer;color:var(--token-font-default,#1f2937);width:100%;}',
      `.${MENU_CLASS} button:hover{background:var(--token-background-strong,rgba(0,0,0,.06));}`,
      `.${MENU_CLASS} button:disabled{color:var(--token-font-muted,#9ca3af);cursor:default;opacity:.72;}`,
      `.${MENU_CLASS} button:disabled:hover{background:transparent;}`,
      `.${MENU_DIVIDER_CLASS}{border:0;border-top:1px solid var(--token-box-default-border,rgba(0,0,0,.12));`,
      'margin:4px 6px;height:0;padding:0;align-self:stretch;}',
    ].join('');
    (document.documentElement || document.head).appendChild(style);
  }

  function ensurePanelStyles(root) {
    if (!root || typeof root.querySelector !== 'function') return;
    if (root.querySelector(`#${PANEL_STYLE_ID}`)) return;
    const style = document.createElement('style');
    style.id = PANEL_STYLE_ID;
    style.textContent = panelOverflowStyleText();
    root.appendChild(style);
  }

  function ensureStyles() {
    ensureDocumentStyles();
  }

  function bindCampaignVariablesPanel(panel) {
    if (!toolsEnabled || !panel || !panel.isConnected) return;
    const api = gcv();
    const root = panelQueryRoot(panel);
    ensurePanelStyles(root);
    if (api) {
      api.bindPanelInteractionRoot(root, {
        onMouseOver: onVariablesPanelMouseOver,
        onMouseOut: onVariablesPanelMouseOut,
        onFocusIn: onVariablesPanelFocusIn,
        onFocusOut: onVariablesPanelFocusOut,
        onClick: onPanelClick,
      });
      return;
    }
    root.addEventListener('mouseover', onVariablesPanelMouseOver, true);
    root.addEventListener('mouseout', onVariablesPanelMouseOut, true);
    root.addEventListener('focusin', onVariablesPanelFocusIn, true);
    root.addEventListener('focusout', onVariablesPanelFocusOut, true);
    root.addEventListener('click', onPanelClick, true);
  }

  function bindAllCampaignVariablesPanels() {
    document.querySelectorAll(PANEL_SELECTOR).forEach(bindCampaignVariablesPanel);
  }

  function closeMenu() {
    if (openMenu) openMenu.remove();
    openMenu = null;
    openMenuAnchor = null;
    document.querySelectorAll(PANEL_SELECTOR).forEach((panel) => {
      panelQueryRoot(panel)
        .querySelectorAll(`.${ROW_MARK_CLASS}.${ROW_MENU_OPEN_CLASS}`)
        .forEach((row) => {
          row.classList.remove(ROW_MENU_OPEN_CLASS);
        });
    });
  }

  function parseVariableNameFromEditorId(id) {
    const raw = String(id || '').trim();
    if (!raw) return '';
    return raw.replace(/^variables-editor-input-/, '').trim();
  }

  function getVariableNameFromRow(row) {
    if (!row) return '';
    const label = row.querySelector('label[readonly-variable-name]');
    if (label) return String(label.getAttribute('readonly-variable-name') || '').trim();
    const byFor = row.querySelector('label[for^="variables-editor-input-"]');
    if (byFor) return parseVariableNameFromEditorId(byFor.getAttribute('for'));
    const input = row.querySelector(
      'input.variable-value, input[id^="variables-editor-input-"], input[type="number"][id^="variables-editor-input-"]'
    );
    if (input && input.id) return parseVariableNameFromEditorId(input.id);
    const select = row.querySelector('select[id^="variables-editor-input-"]');
    if (select && select.id) return parseVariableNameFromEditorId(select.id);
    return '';
  }

  function getVariableLabelFromRow(row) {
    const label = row.querySelector('label.e-field__label, label[readonly-variable-name]');
    if (label && label.textContent) return label.textContent.trim();
    return getVariableNameFromRow(row);
  }

  function rowHasValueControl(row) {
    if (!row) return false;
    return !!(
      row.querySelector('input.variable-value') ||
      row.querySelector('select') ||
      row.querySelector('input[type="number"]') ||
      row.querySelector('vce-color-input')
    );
  }

  function isRowReadOnly(row) {
    if (!row) return true;
    const text = row.querySelector('input.variable-value:not([type="number"])');
    if (text) return text.disabled || text.readOnly || text.hasAttribute('readonly');
    const num = row.querySelector('input[type="number"]');
    if (num) return num.disabled || num.readOnly || num.hasAttribute('readonly');
    const select = row.querySelector('select');
    if (select) return select.disabled;
    const colorHandler = row.querySelector(
      'vce-color-input input.e-colorinput__input, vce-color-input input[type="text"], vce-color-input input[type="color"]'
    );
    if (colorHandler) {
      return colorHandler.disabled || colorHandler.readOnly || colorHandler.hasAttribute('readonly');
    }
    return true;
  }

  function isRowWithOverflowMenu(row) {
    if (!row || !rowHasValueControl(row)) return false;
    if (!getVariableNameFromRow(row)) return false;
    if (!isCampaignEditable()) return true;
    return !isRowReadOnly(row);
  }

  function normalizeVariableType(type) {
    const t = String(type == null ? '' : type)
      .trim()
      .toLowerCase();
    if (!t || t === 'text' || t === 'string') return 'text';
    if (
      t === 'integer' ||
      t === 'int' ||
      t === 'float' ||
      t === 'double' ||
      t === 'decimal' ||
      t === 'numeric' ||
      t === 'number'
    ) {
      return 'number';
    }
    return t;
  }

  function getRowVariableTypeFromDom(row) {
    if (!row) return 'text';
    if (row.querySelector('vce-color-input')) return 'color';
    if (row.querySelector('select')) return 'select';
    if (row.querySelector('input[type="number"]')) return 'number';
    return 'text';
  }

  function variableTypesCompatible(sourceType, targetType) {
    return normalizeVariableType(sourceType) === normalizeVariableType(targetType);
  }

  function pasteLabelForCopiedType(normalizedType, copyMode) {
    const kind = normalizeVariableType(normalizedType);
    let noun = 'text';
    if (kind === 'color') noun = 'color';
    else if (kind === 'number') noun = 'number';
    else if (kind === 'select') noun = 'selection';
    const base = `Paste ${noun}`;
    return copyMode === 'all' ? `${base} (all languages)` : base;
  }

  function requestVariableMeta(variableName) {
    return postMessageRequest(VARIABLE_META_RESPONSE, VARIABLE_META_REQUEST, { variableName }, 4000);
  }

  async function resolveVariableType(cachedType, variableName) {
    if (cachedType != null && String(cachedType).trim() !== '') {
      const normalized = normalizeVariableType(cachedType);
      const name = String(variableName || '').trim();
      const row = name ? findVariableRowByName(name) : null;
      const domNorm = row ? normalizeVariableType(getRowVariableTypeFromDom(row)) : 'text';
      if (domNorm !== 'text' && domNorm !== normalized) return domNorm;
      return normalized;
    }
    const name = String(variableName || '').trim();
    if (!name) return 'text';
    const meta = await requestVariableMeta(name);
    if (meta && meta.ok && meta.variableType != null) {
      return normalizeVariableType(meta.variableType);
    }
    const row = findVariableRowByName(name);
    if (row) return normalizeVariableType(getRowVariableTypeFromDom(row));
    return 'text';
  }

  async function resolvePasteMenuState(targetVariableName) {
    const stored = await readSessionCopy();
    const mode = stored ? inferCopyMode(stored) : 'single';
    const sourceTypeNorm = stored
      ? await resolveVariableType(stored.variableType, stored.variableName)
      : 'text';
    const label = pasteLabelForCopiedType(sourceTypeNorm, mode);

    if (!isCampaignEditable()) {
      return { enabled: false, label };
    }
    if (!stored) {
      return { enabled: false, label };
    }
    const template = await requestCurrentTemplateId();
    if (!template || !template.ok) {
      return { enabled: false, label };
    }
    if (String(stored.templateId || '') !== String(template.templateId || '')) {
      return { enabled: false, label };
    }
    const targetName = String(targetVariableName || '').trim();
    if (!targetName) {
      return { enabled: false, label };
    }
    const targetType = await resolveVariableType(null, targetName);
    if (!variableTypesCompatible(sourceTypeNorm, targetType)) {
      return { enabled: false, label };
    }
    return { enabled: true, label };
  }

  function appendOverflowMenuDivider(menu) {
    const divider = document.createElement('div');
    divider.className = MENU_DIVIDER_CLASS;
    divider.setAttribute('role', 'separator');
    menu.appendChild(divider);
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function orderedLocaleKeys(byLocale) {
    const map = byLocale && typeof byLocale === 'object' ? byLocale : {};
    const keys = Object.keys(map);
    const ordered = [];
    const seen = new Set();
    if (typeof window.gemGetCampaignLanguages === 'function') {
      window.gemGetCampaignLanguages().forEach((entry) => {
        const key = entry && entry.value != null ? String(entry.value) : '';
        if (!key || !Object.prototype.hasOwnProperty.call(map, key) || seen.has(key)) return;
        seen.add(key);
        ordered.push(key);
      });
    }
    keys.sort().forEach((key) => {
      if (seen.has(key)) return;
      seen.add(key);
      ordered.push(key);
    });
    return ordered;
  }

  function getPasteHintLines(stored) {
    const name = storedDisplayName(stored);
    const mode = inferCopyMode(stored);
    const keys = orderedLocaleKeys(stored.byLocale || {});
    let langLine = '';
    if (mode === 'all') {
      const labels = keys.map((locKey) => localeLabel(locKey)).filter(Boolean);
      if (labels.length) {
        langLine = labels.join(', ');
      } else {
        const count = Object.keys(stored.byLocale || {}).length;
        langLine = `${count} language${count === 1 ? '' : 's'}`;
      }
    } else {
      langLine = keys.length ? localeLabel(keys[0]) : 'Current language';
    }
    return { name, langLine };
  }

  function formatPasteHintTitle(stored) {
    const lines = getPasteHintLines(stored);
    return `${lines.name}\n${lines.langLine}`;
  }

  function unbindCompareModalEscape() {
    if (typeof compareModalEscapeUnsub === 'function') {
      try {
        compareModalEscapeUnsub();
      } catch (_) {}
    }
    compareModalEscapeUnsub = null;
  }

  function closeCompareModal() {
    const modal = document.getElementById(COMPARE_MODAL_ID);
    unbindCompareModalEscape();
    if (!modal) return;
    if (typeof window.gemLayerRelease === 'function') {
      window.gemLayerRelease(modal);
    }
    modal.remove();
  }

  function formatCompareValue(value) {
    if (value == null || value === '') return '—';
    if (typeof value === 'object') {
      try {
        return JSON.stringify(value);
      } catch (_) {
        return String(value);
      }
    }
    return String(value);
  }

  function renderCompareValueCell(locKey, byLocale, compareMeta) {
    const val = formatCompareValue(byLocale[locKey]);
    if (val === '—') return escapeHtml(val);
    const meta = compareMeta && compareMeta[locKey];
    const raw = byLocale[locKey];
    let html = '';
    if (meta && meta.isColor && isHexColor(raw)) {
      html +=
        '<span class="gem-campaign-var-compare-swatch" style="background:' +
        escapeHtml(String(raw).trim()) +
        '"></span>';
    }
    html += escapeHtml(val);
    if (meta && meta.equalsDefault) {
      html += ' <span class="gem-campaign-var-compare-default-badge">Same as default</span>';
    }
    return html;
  }

  function openCompareValuesModal(variableName, displayLabel, byLocale, compareMeta) {
    closeCompareModal();
    ensureStyles();

    const title = displayLabel && displayLabel !== variableName ? displayLabel : variableName;
    const rows = orderedLocaleKeys(byLocale)
      .map((locKey) => {
        return (
          '<tr><td>' +
          escapeHtml(localeLabel(locKey)) +
          '</td><td class="gem-campaign-var-compare-value">' +
          renderCompareValueCell(locKey, byLocale, compareMeta) +
          '</td></tr>'
        );
      })
      .join('');

    const modal = document.createElement('div');
    modal.id = COMPARE_MODAL_ID;
    modal.className = 'gem-welcome-modal gem-layer-modal';
    modal.innerHTML =
      '<div class="gem-welcome-modal__panel" role="dialog" aria-modal="true" aria-labelledby="gem-campaign-var-compare-title">' +
      '<div class="gem-welcome-modal__header">' +
      '<div id="gem-campaign-var-compare-title" style="font-weight:600;">Compare languages</div>' +
      '<button type="button" class="e-btn e-btn-borderless e-btn-onlyicon gem-welcome-modal__close" aria-label="Close">✕</button>' +
      '</div>' +
      '<div class="gem-welcome-modal__body gem-scrollable" style="max-height:70vh;overflow-y:auto;">' +
      '<p class="gem-campaign-var-compare-meta"><strong>' +
      escapeHtml(title) +
      '</strong><br><span>' +
      escapeHtml(variableName) +
      '</span></p>' +
      '<table class="gem-campaign-var-compare-table"><thead><tr><th>Language</th><th>Value</th></tr></thead><tbody>' +
      rows +
      '</tbody></table>' +
      '</div></div>';

    document.body.appendChild(modal);
    if (typeof window.gemLayerRaise === 'function') {
      window.gemLayerRaise(modal, { tier: 'modal' });
    }
    modal.tabIndex = -1;

    const closeModal = () => closeCompareModal();

    modal.addEventListener('click', (e) => {
      if (e.target === modal || e.target.classList.contains('gem-welcome-modal__close')) {
        closeModal();
      }
    });

    if (typeof window.gemLayerBindEscape === 'function') {
      compareModalEscapeUnsub = window.gemLayerBindEscape(closeModal, {
        whileConnected: () => !!document.getElementById(COMPARE_MODAL_ID),
      });
    } else {
      const onEscape = (e) => {
        if (e.key !== 'Escape' && e.code !== 'Escape') return;
        if (!document.getElementById(COMPARE_MODAL_ID)) {
          unbindCompareModalEscape();
          return;
        }
        closeModal();
        e.preventDefault();
        e.stopPropagation();
      };
      document.addEventListener('keydown', onEscape, true);
      compareModalEscapeUnsub = () => document.removeEventListener('keydown', onEscape, true);
    }

    requestAnimationFrame(() => {
      try {
        modal.focus({ preventScroll: true });
      } catch (_) {
        try {
          modal.focus();
        } catch (_) {}
      }
    });
  }

  async function blurActiveVariableField() {
    const active = document.activeElement;
    if (!active) return;
    const panel = document.querySelector(PANEL_SELECTOR);
    if (!panel || !panel.contains(active)) return;
    const inRow =
      active.matches(
        'input.variable-value, textarea.gem-variable-wrap-textarea, select, input[type="number"], vce-color-input input, .e-colorinput__input'
      ) || (active.closest && active.closest(ROW_SELECTOR));
    if (!inRow) return;
    try {
      active.blur();
    } catch (_) {}
    await new Promise((resolve) => setTimeout(resolve, 120));
  }

  function postMessageRequest(responseSource, requestSource, payload, timeoutMs) {
    return new Promise((resolve) => {
      const requestId = 'gem-var-' + Date.now() + '-' + Math.random().toString(36).slice(2);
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
        if (!data || data.source !== responseSource || data.requestId !== requestId) return;
        finish(data);
      };
      window.addEventListener('message', onMessage);
      const timer = setTimeout(
        () => finish({ ok: false, error: 'The editor did not respond in time.' }),
        timeoutMs || 5000
      );
      try {
        window.postMessage(Object.assign({ source: requestSource, requestId }, payload), '*');
      } catch (err) {
        finish({ ok: false, error: err && err.message ? err.message : 'Request failed.' });
      }
    });
  }

  function requestCurrentTemplateId() {
    return postMessageRequest(
      'gem-campaign-template-response',
      'gem-campaign-template-request',
      {},
      4000
    );
  }

  function readSessionCopyFromBackground() {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve(null);
          return;
        }
        chrome.runtime.sendMessage({ action: 'gemVariableCopyStorageGet' }, (res) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          const raw = res && res.ok ? res.value : null;
          if (!raw || raw.gemVariableCopy !== 1 || raw.scope !== 'campaign') {
            resolve(null);
            return;
          }
          resolve(raw);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function readSessionCopyDirect() {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.storage || !chrome.storage.session) {
          resolve(null);
          return;
        }
        chrome.storage.session.get(SESSION_KEY, (result) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          const raw = result && result[SESSION_KEY];
          if (!raw || raw.gemVariableCopy !== 1 || raw.scope !== 'campaign') {
            resolve(null);
            return;
          }
          resolve(raw);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function readSessionCopy() {
    return readSessionCopyFromBackground().then((fromBg) => {
      if (fromBg) return fromBg;
      return readSessionCopyDirect();
    });
  }

  function writeSessionCopyToBackground(payload) {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve({ ok: false });
          return;
        }
        chrome.runtime.sendMessage({ action: 'gemVariableCopyStorageSet', payload }, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(res && res.ok ? { ok: true } : { ok: false, error: res && res.error });
        });
      } catch (err) {
        resolve({ ok: false, error: err && err.message ? err.message : 'send_failed' });
      }
    });
  }

  function writeSessionCopyDirect(payload) {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.storage || !chrome.storage.session) {
          resolve({ ok: false });
          return;
        }
        chrome.storage.session.set({ [SESSION_KEY]: payload }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve({ ok: true });
        });
      } catch (err) {
        resolve({ ok: false, error: err && err.message ? err.message : 'set_failed' });
      }
    });
  }

  async function writeSessionCopy(payload) {
    let serialized = null;
    try {
      serialized = JSON.parse(JSON.stringify(payload || {}));
    } catch (_) {
      return { ok: false, error: 'not_serializable' };
    }
    const viaBackground = await writeSessionCopyToBackground(serialized);
    if (viaBackground.ok) return viaBackground;
    const direct = await writeSessionCopyDirect(serialized);
    if (direct.ok) return direct;
    return { ok: false, error: viaBackground.error || direct.error || 'save_failed' };
  }

  function isValidUndoRecord(raw) {
    return !!(raw && raw.gemVariableUndo === 1 && raw.variableName && raw.byLocale && typeof raw.byLocale === 'object');
  }

  function readSessionUndoFromBackground() {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve(null);
          return;
        }
        chrome.runtime.sendMessage({ action: 'gemVariableUndoStorageGet' }, (res) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          const raw = res && res.ok ? res.value : null;
          resolve(isValidUndoRecord(raw) ? raw : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function readSessionUndoDirect() {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.storage || !chrome.storage.session) {
          resolve(null);
          return;
        }
        chrome.storage.session.get(UNDO_SESSION_KEY, (result) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          const raw = result && result[UNDO_SESSION_KEY];
          resolve(isValidUndoRecord(raw) ? raw : null);
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  function readSessionUndo() {
    return readSessionUndoFromBackground().then((fromBg) => {
      if (fromBg) return fromBg;
      return readSessionUndoDirect();
    });
  }

  function writeSessionUndoToBackground(payload) {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve({ ok: false });
          return;
        }
        chrome.runtime.sendMessage({ action: 'gemVariableUndoStorageSet', payload }, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(res && res.ok ? { ok: true } : { ok: false, error: res && res.error });
        });
      } catch (err) {
        resolve({ ok: false, error: err && err.message ? err.message : 'send_failed' });
      }
    });
  }

  function writeSessionUndoDirect(payload) {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.storage || !chrome.storage.session) {
          resolve({ ok: false });
          return;
        }
        chrome.storage.session.set({ [UNDO_SESSION_KEY]: payload }, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve({ ok: true });
        });
      } catch (err) {
        resolve({ ok: false, error: err && err.message ? err.message : 'set_failed' });
      }
    });
  }

  async function writeSessionUndo(payload) {
    let serialized = null;
    try {
      serialized = JSON.parse(JSON.stringify(payload || {}));
    } catch (_) {
      return { ok: false, error: 'not_serializable' };
    }
    if (!isValidUndoRecord(serialized)) return { ok: false, error: 'invalid_undo' };
    const viaBackground = await writeSessionUndoToBackground(serialized);
    if (viaBackground.ok) return viaBackground;
    const direct = await writeSessionUndoDirect(serialized);
    if (direct.ok) return direct;
    return { ok: false, error: viaBackground.error || direct.error || 'save_failed' };
  }

  function clearSessionUndoToBackground() {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
          resolve({ ok: false });
          return;
        }
        chrome.runtime.sendMessage({ action: 'gemVariableUndoStorageClear' }, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve(res && res.ok ? { ok: true } : { ok: false, error: res && res.error });
        });
      } catch (err) {
        resolve({ ok: false, error: err && err.message ? err.message : 'send_failed' });
      }
    });
  }

  function clearSessionUndoDirect() {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.storage || !chrome.storage.session) {
          resolve({ ok: false });
          return;
        }
        chrome.storage.session.remove(UNDO_SESSION_KEY, () => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve({ ok: true });
        });
      } catch (err) {
        resolve({ ok: false, error: err && err.message ? err.message : 'set_failed' });
      }
    });
  }

  async function clearSessionUndo() {
    const viaBackground = await clearSessionUndoToBackground();
    if (viaBackground.ok) return viaBackground;
    return clearSessionUndoDirect();
  }

  function undoDisplayName(undo) {
    if (!undo) return '';
    const saved = String(undo.variableLabel || '').trim();
    if (saved) return saved;
    const row = findVariableRowByName(undo.variableName);
    if (row) {
      const fromRow = getVariableLabelFromRow(row);
      if (fromRow) return fromRow;
    }
    return String(undo.variableName || '').trim();
  }

  function enrichUndoRecord(record, displayLabel) {
    if (!isValidUndoRecord(record)) return null;
    let copy = null;
    try {
      copy = JSON.parse(JSON.stringify(record));
    } catch (_) {
      return null;
    }
    const label = String(displayLabel || '').trim();
    if (label) {
      copy.variableLabel = label;
    } else if (!String(copy.variableLabel || '').trim()) {
      const row = findVariableRowByName(copy.variableName);
      if (row) {
        const fromRow = getVariableLabelFromRow(row);
        if (fromRow) copy.variableLabel = fromRow;
      }
    }
    return copy;
  }

  async function persistUndoFromResult(result, displayLabel) {
    if (!result || !result.ok || !result.undoRecord) return;
    const enriched = enrichUndoRecord(result.undoRecord, displayLabel);
    if (!enriched) return;
    const saved = await writeSessionUndo(enriched);
    if (!saved.ok) {
      const detail = saved.error ? ` (${saved.error})` : '';
      toast(`Change applied but undo could not be saved.${detail}`, 'error');
    }
  }

  function resolveStoredVariableType(copyResult, options) {
    const fromConfig =
      copyResult && copyResult.variableType != null ? String(copyResult.variableType) : 'string';
    const domType =
      options && options.domVariableType != null ? String(options.domVariableType) : '';
    const configNorm = normalizeVariableType(fromConfig);
    const domNorm = normalizeVariableType(domType);
    if (domNorm !== 'text') return domNorm;
    return configNorm;
  }

  function buildStoredPayload(copyResult, options) {
    const allLanguages = !!(options && options.allLanguages);
    const displayLabel = options && options.displayLabel != null ? String(options.displayLabel).trim() : '';
    const variableType = resolveStoredVariableType(copyResult, options);
    return {
      gemVariableCopy: 1,
      scope: 'campaign',
      templateId: String(copyResult.templateId || ''),
      variableName: String(copyResult.variableName || ''),
      variableLabel: displayLabel || String(copyResult.variableName || ''),
      variableType,
      byLocale: copyResult.byLocale && typeof copyResult.byLocale === 'object' ? copyResult.byLocale : {},
      copyMode: allLanguages ? 'all' : 'single',
      copiedAt: Date.now(),
    };
  }

  async function runCopy(variableName, allLanguages, displayLabel) {
    await blurActiveVariableField();
    const result = await postMessageRequest(COPY_RESPONSE, COPY_REQUEST, {
      variableName,
      allLanguages: !!allLanguages,
    });
    if (!result || !result.ok) {
      toast((result && result.error) || 'Could not copy the variable.', 'error');
      return;
    }
    const copyRow = findVariableRowByName(variableName);
    const domVariableType = copyRow ? getRowVariableTypeFromDom(copyRow) : '';
    const stored = buildStoredPayload(result, {
      allLanguages: !!allLanguages,
      displayLabel: displayLabel,
      domVariableType,
    });
    const saved = await writeSessionCopy(stored);
    if (!saved.ok) {
      const detail = saved.error ? ` (${saved.error})` : '';
      toast(`Copy succeeded but could not save for paste.${detail}`, 'error');
      return;
    }
    const name = storedDisplayName(stored);
    if (allLanguages) {
      const count = Object.keys(stored.byLocale || {}).length;
      toast(`Copied “${name}” for ${count} languages.`);
    } else {
      const locales = Object.keys(stored.byLocale || {});
      const lang = locales.length ? localeLabel(locales[0]) : 'this language';
      toast(`Copied “${name}” for ${lang}.`);
    }
    void refreshPasteButton();
  }

  async function runPaste(targetVariableName, displayLabel) {
    const stored = await readSessionCopy();
    if (!stored) {
      toast('There is no copied variable to paste.', 'error');
      return;
    }
    const template = await requestCurrentTemplateId();
    if (!template || !template.ok) {
      toast((template && template.error) || 'Could not read this email template.', 'error');
      return;
    }
    if (String(stored.templateId || '') !== String(template.templateId || '')) {
      toast('This variable was copied from an email with a different template.', 'error');
      return;
    }
    const targetName = String(targetVariableName || stored.variableName || '').trim();
    if (!targetName) {
      toast('Choose a variable to paste into.', 'error');
      return;
    }
    const pasteState = await resolvePasteMenuState(targetName);
    if (!pasteState.enabled) {
      toast('Pasted values cannot be applied to this field.', 'error');
      return;
    }
    const payload = Object.assign({}, stored, {
      variableName: targetName,
      variableLabel:
        String(displayLabel || '').trim() ||
        String(stored.variableLabel || '').trim() ||
        targetName,
    });
    await blurActiveVariableField();
    const result = await postMessageRequest(PASTE_RESPONSE, PASTE_REQUEST, {
      body: JSON.stringify(payload),
    });
    if (!result || !result.ok) {
      toast((result && result.error) || 'Could not paste the variable.', 'error');
      return;
    }
    const name = storedDisplayName(stored) || String(result.variableName || stored.variableName || '');
    const mode = inferCopyMode(stored);
    if (mode === 'all') {
      const count = Number(result.applied) || Object.keys(stored.byLocale || {}).length;
      toast(`Pasted “${name}” into ${count} languages.`);
    } else {
      const keys = Object.keys(stored.byLocale || {});
      const lang = keys.length ? localeLabel(keys[0]) : 'the current language';
      toast(`Pasted “${name}” for ${lang}.`);
    }
    await persistUndoFromResult(result, name);
    void refreshPasteButton();
  }

  async function runUndo() {
    const undo = await readSessionUndo();
    if (!undo) {
      toast('There is nothing to undo.', 'error');
      void refreshPasteButton();
      return;
    }
    const template = await requestCurrentTemplateId();
    if (!template || !template.ok) {
      toast((template && template.error) || 'Could not read this email template.', 'error');
      return;
    }
    if (String(undo.templateId || '') !== String(template.templateId || '')) {
      toast('This undo belongs to an email with a different template.', 'error');
      void refreshPasteButton();
      return;
    }
    if (
      String(undo.campaignId || '') &&
      String(template.campaignId || '') &&
      String(undo.campaignId || '') !== String(template.campaignId || '')
    ) {
      toast('This undo belongs to a different campaign.', 'error');
      void refreshPasteButton();
      return;
    }
    await blurActiveVariableField();
    const result = await postMessageRequest(UNDO_RESPONSE, UNDO_REQUEST, {
      body: JSON.stringify(undo),
    });
    if (!result || !result.ok) {
      toast((result && result.error) || 'Could not undo the variable change.', 'error');
      return;
    }
    const name = undoDisplayName(undo) || String(result.variableName || undo.variableName || '');
    toast(`Restored “${name}” across all languages.`);
    await clearSessionUndo();
    void refreshPasteButton();
  }

  async function runDuplicateToAllLanguages(variableName, displayLabel) {
    await blurActiveVariableField();
    const result = await postMessageRequest(DUPLICATE_RESPONSE, DUPLICATE_REQUEST, { variableName });
    if (!result || !result.ok) {
      toast((result && result.error) || 'Could not duplicate the variable.', 'error');
      return;
    }
    const name =
      String(displayLabel || '').trim() ||
      storedDisplayName({ variableName: result.variableName || variableName }) ||
      String(result.variableName || variableName || '');
    const count = Number(result.applied) || 0;
    toast(`Set “${name}” to this value in ${count} language${count === 1 ? '' : 's'}.`);
    await persistUndoFromResult(result, name);
    void refreshPasteButton();
  }

  async function runCompareValues(variableName, displayLabel) {
    await blurActiveVariableField();
    const result = await postMessageRequest(COPY_RESPONSE, COPY_REQUEST, {
      variableName,
      allLanguages: true,
      forCompare: true,
    });
    if (!result || !result.ok) {
      toast((result && result.error) || 'Could not read variable values.', 'error');
      return;
    }
    openCompareValuesModal(
      String(result.variableName || variableName),
      displayLabel,
      result.byLocale || {},
      result.compareMeta || null
    );
  }

  async function openOverflowMenu(anchor, variableName, displayLabel) {
    closeMenu();
    ensureStyles();
    const menuRow = anchor && anchor.closest ? anchor.closest(ROW_SELECTOR) : null;
    if (menuRow) menuRow.classList.add(ROW_MENU_OPEN_CLASS);
    const pasteState = await resolvePasteMenuState(variableName);
    if (!anchor || !anchor.isConnected) {
      if (menuRow) menuRow.classList.remove(ROW_MENU_OPEN_CLASS);
      return;
    }
    const menu = document.createElement('div');
    menu.className = MENU_CLASS;
    menu.setAttribute('role', 'menu');

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => {
      closeMenu();
      void runCopy(variableName, false, displayLabel);
    });
    menu.appendChild(copyBtn);

    const multiLang = getLanguageCount() >= 2;
    if (multiLang) {
      const copyAllBtn = document.createElement('button');
      copyAllBtn.type = 'button';
      copyAllBtn.textContent = 'Copy all languages';
      copyAllBtn.addEventListener('click', () => {
        closeMenu();
        void runCopy(variableName, true, displayLabel);
      });
      menu.appendChild(copyAllBtn);
    }

    const pasteBtn = document.createElement('button');
    pasteBtn.type = 'button';
    pasteBtn.textContent = pasteState.label;
    pasteBtn.disabled = !pasteState.enabled;
    if (pasteState.enabled) {
      pasteBtn.addEventListener('click', () => {
        closeMenu();
        void runPaste(variableName, displayLabel);
      });
    }
    menu.appendChild(pasteBtn);
    appendOverflowMenuDivider(menu);

    if (multiLang) {
      const compareBtn = document.createElement('button');
      compareBtn.type = 'button';
      compareBtn.textContent = 'Compare languages';
      compareBtn.addEventListener('click', () => {
        closeMenu();
        void runCompareValues(variableName, displayLabel);
      });
      menu.appendChild(compareBtn);

      if (isCampaignEditable()) {
        const duplicateBtn = document.createElement('button');
        duplicateBtn.type = 'button';
        duplicateBtn.textContent = 'Set all languages to this value';
        duplicateBtn.addEventListener('click', () => {
          closeMenu();
          const rowForConfirm = findVariableRowByName(variableName);
          const friendly =
            String(displayLabel || '').trim() ||
            (rowForConfirm && getVariableLabelFromRow(rowForConfirm)) ||
            String(variableName || '').trim() ||
            'this variable';
          const ok = window.confirm(
            `Set all languages to the current value of “${friendly}”?\n\nThis overwrites the value in every language.`
          );
          if (!ok) return;
          void runDuplicateToAllLanguages(variableName, displayLabel);
        });
        menu.appendChild(duplicateBtn);
      }
    }

    document.body.appendChild(menu);
    const rect = anchor.getBoundingClientRect();
    menu.style.left = Math.max(8, rect.left) + 'px';
    menu.style.top = Math.max(8, rect.bottom + 4) + 'px';
    openMenu = menu;
    openMenuAnchor = anchor;
  }

  function getValueGrid(row) {
    return row.querySelector(':scope > div:nth-of-type(2), :scope > .e-grid:nth-of-type(2)');
  }

  function ensureOverflowForRow(row) {
    if (!toolsEnabled || !styleSettingsPanelVisible()) return null;
    if (!row || !row.isConnected) return null;

    const existingSlot = row.querySelector('.gem-campaign-var-overflow-slot');
    if (existingSlot) {
      return existingSlot.querySelector(`.${OVERFLOW_BTN_CLASS}`);
    }

    if (!isRowWithOverflowMenu(row)) return null;

    const valueGrid = getValueGrid(row);
    if (!valueGrid) return null;

    ensureStyles();
    const styleRoot =
      typeof row.getRootNode === 'function' ? row.getRootNode() : document;
    if (styleRoot && styleRoot !== document) ensurePanelStyles(styleRoot);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = OVERFLOW_BTN_CLASS;
    btn.setAttribute('aria-label', 'Variable actions');
    btn.setAttribute('aria-haspopup', 'menu');
    btn.textContent = '⋮';
    btn.dataset.gemVarName = getVariableNameFromRow(row);

    const slot = document.createElement('div');
    slot.className = 'gem-campaign-var-overflow-slot';
    slot.appendChild(btn);
    valueGrid.insertBefore(slot, valueGrid.firstChild);
    row.classList.add(ROW_MARK_CLASS);
    row.setAttribute(ROW_READY_ATTR, '1');
    return btn;
  }

  function shouldKeepOverflowOnRow(row) {
    if (!row) return false;
    if (row.classList.contains(ROW_MENU_OPEN_CLASS)) return true;
    if (openMenuAnchor && row.contains(openMenuAnchor)) return true;
    return false;
  }

  function removeOverflowFromRow(row) {
    if (!row || !row.isConnected || shouldKeepOverflowOnRow(row)) return;
    const slot = row.querySelector('.gem-campaign-var-overflow-slot');
    if (slot) slot.remove();
    row.classList.remove(ROW_MARK_CLASS);
    row.removeAttribute(ROW_READY_ATTR);
  }

  function onVariablesPanelMouseOver(event) {
    const row = findVariablesRowFromTarget(event.target);
    if (!row) return;
    if (event.relatedTarget && row.contains(event.relatedTarget)) return;
    ensureOverflowForRow(row);
  }

  function onVariablesPanelFocusIn(event) {
    const row = findVariablesRowFromTarget(event.target);
    if (!row) return;
    ensureOverflowForRow(row);
  }

  function onVariablesPanelMouseOut(event) {
    const row = findVariablesRowFromTarget(event.target);
    if (!row) return;
    const related = event.relatedTarget;
    if (related && row.contains(related)) return;
    if (openMenu && related && openMenu.contains(related)) return;
    removeOverflowFromRow(row);
  }

  function onVariablesPanelFocusOut(event) {
    const row = findVariablesRowFromTarget(event.target);
    if (!row) return;
    const related = event.relatedTarget;
    if (related && row.contains(related)) return;
    if (shouldKeepOverflowOnRow(row)) return;
    requestAnimationFrame(() => {
      if (row.contains(document.activeElement)) return;
      removeOverflowFromRow(row);
    });
  }

  function collectVariablesPanelsFromMutations(mutations) {
    const panels = new Set();

    function considerElement(el) {
      if (!el || el.nodeType !== 1 || !el.matches) return;
      if (el.matches(PANEL_SELECTOR)) {
        panels.add(el);
        return;
      }
      if (el.matches(EDITOR_SELECTOR)) {
        const panel = el.closest(PANEL_SELECTOR);
        if (panel) panels.add(panel);
        return;
      }
      if (typeof el.querySelectorAll !== 'function') return;
      el.querySelectorAll(PANEL_SELECTOR).forEach((panel) => panels.add(panel));
    }

    if (!mutations || !mutations.length) {
      document.querySelectorAll(PANEL_SELECTOR).forEach((panel) => panels.add(panel));
      return panels;
    }

    mutations.forEach((mutation) => {
      if (mutation.type !== 'childList' || !mutation.addedNodes.length) return;
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType !== 1) return;
        considerElement(node);
      });
    });

    return panels;
  }

  function mutationsAffectVariablesPanel(mutations) {
    const panels = collectVariablesPanelsFromMutations(mutations);
    return panels.size > 0;
  }

  function flushScheduledScan() {
    scanFlushQueued = false;
    pendingScanPanels.clear();
    if (!toolsEnabled) return;
    ensureStyles();
    bindAllCampaignVariablesPanels();
    const api = gcv();
    if (api) api.refreshVisibleRowScan();
    const refreshPaste = () => refreshPasteButtonsForOpenPanels();
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(refreshPaste, { timeout: 500 });
    } else {
      requestAnimationFrame(refreshPaste);
    }
  }

  function scheduleVariablesScan(mutations) {
    if (!toolsEnabled) return;
    const panels = collectVariablesPanelsFromMutations(mutations);
    panels.forEach((panel) => pendingScanPanels.add(panel));
    if (!pendingScanPanels.size) return;

    if (scanFlushQueued) return;
    scanFlushQueued = true;
    requestAnimationFrame(flushScheduledScan);
  }

  function refreshPasteButtonsForOpenPanels() {
    const panels = document.querySelectorAll(PANEL_SELECTOR);
    if (!panels.length) return;
    panels.forEach((panel) => {
      if (panel.isConnected) void ensurePasteButton(panel);
    });
  }

  function refreshPasteButton() {
    refreshPasteButtonsForOpenPanels();
  }

  function scheduleTabActivePasteRefresh() {
    if (document.hidden) return;
    if (!document.querySelector(PANEL_SELECTOR)) return;
    clearTimeout(tabActivePasteTimer);
    tabActivePasteTimer = setTimeout(() => {
      tabActivePasteTimer = 0;
      refreshPasteButtonsForOpenPanels();
    }, 0);
  }

  function dedupePasteButtons(container) {
    if (!container || !container.querySelectorAll) return null;
    const buttons = container.querySelectorAll(`#${PASTE_BTN_ID}, .gem-campaign-var-paste-btn`);
    buttons.forEach((el, index) => {
      if (index > 0) el.remove();
    });
    return container.querySelector(`#${PASTE_BTN_ID}`);
  }

  function dedupeUndoButtons(container) {
    if (!container || !container.querySelectorAll) return null;
    const buttons = container.querySelectorAll(`#${UNDO_BTN_ID}, .gem-campaign-var-undo-btn`);
    buttons.forEach((el, index) => {
      if (index > 0) el.remove();
    });
    return container.querySelector(`#${UNDO_BTN_ID}`);
  }

  function removePasteClusterArtifacts(host) {
    if (!host) return;
    host.querySelectorAll(
      `.${PASTE_CLUSTER_CLASS}, #${PASTE_BTN_ID}, #${UNDO_BTN_ID}, .gem-campaign-var-paste-btn, .gem-campaign-var-undo-btn`
    ).forEach((el) => el.remove());
  }

  function campaignVariablesSectionFromHeader(header) {
    if (!header) return null;
    if (header.closest) {
      const section = header.closest('.e-section');
      if (section) return section;
    }
    return header.parentElement || null;
  }

  function getOrCreatePasteRow(root, header) {
    const section = campaignVariablesSectionFromHeader(header);
    if (!section) return null;
    let row = null;
    try {
      row = section.querySelector(`:scope > .${PASTE_ROW_CLASS}`);
    } catch (_) {
      row = section.querySelector(`.${PASTE_ROW_CLASS}`);
    }
    if (!row) {
      row = document.createElement('div');
      row.className = PASTE_ROW_CLASS;
      let content = null;
      try {
        content = section.querySelector(':scope > .e-section__content');
      } catch (_) {
        content = section.querySelector('.e-section__content');
      }
      if (content) section.insertBefore(row, content);
      else if (header.nextSibling) section.insertBefore(row, header.nextSibling);
      else section.appendChild(row);
    } else if (header.nextSibling !== row) {
      let content = null;
      try {
        content = section.querySelector(':scope > .e-section__content');
      } catch (_) {
        content = section.querySelector('.e-section__content');
      }
      if (content) section.insertBefore(row, content);
      else section.insertBefore(row, header.nextSibling);
    }
    return row;
  }

  function removePasteUi(root, header) {
    const section = campaignVariablesSectionFromHeader(header);
    if (section) {
      let row = null;
      try {
        row = section.querySelector(`:scope > .${PASTE_ROW_CLASS}`);
      } catch (_) {
        row = section.querySelector(`.${PASTE_ROW_CLASS}`);
      }
      if (row) {
        removePasteClusterArtifacts(row);
        if (!row.childElementCount) row.remove();
      }
    }
    if (header) {
      const actions = header.querySelector('.e-section__actions');
      if (actions) removePasteClusterArtifacts(actions);
    }
    if (root) removePasteClusterArtifacts(root);
  }

  function ensurePasteButton(panel) {
    const next = pasteEnsureChain.then(() => ensurePasteButtonInner(panel));
    pasteEnsureChain = next.catch(() => {});
    return next;
  }

  async function ensurePasteButtonInner(panel) {
    const root = panelQueryRoot(panel);
    const header = root.querySelector('.e-section__header');
    if (!header) return;
    ensurePanelStyles(root);

    const editable = isCampaignEditable();
    const [undoStored, template] = await Promise.all([readSessionUndo(), requestCurrentTemplateId()]);
    const templateOk = template && template.ok;
    const showUndo =
      editable &&
      undoStored &&
      templateOk &&
      String(undoStored.templateId || '') === String(template.templateId || '') &&
      (!undoStored.campaignId ||
        !template.campaignId ||
        String(undoStored.campaignId || '') === String(template.campaignId || ''));

    if (!showUndo) {
      removePasteUi(root, header);
      return;
    }

    const pasteRow = getOrCreatePasteRow(root, header);
    if (!pasteRow) return;

    const clusters = pasteRow.querySelectorAll(`.${PASTE_CLUSTER_CLASS}`);
    clusters.forEach((el, index) => {
      if (index > 0) el.remove();
    });
    const headerActions = header.querySelector('.e-section__actions');
    if (headerActions) removePasteClusterArtifacts(headerActions);

    let cluster = pasteRow.querySelector(`.${PASTE_CLUSTER_CLASS}`);
    if (!cluster) {
      cluster = document.createElement('div');
      cluster.className = PASTE_CLUSTER_CLASS;
      pasteRow.appendChild(cluster);
    }

    cluster.querySelectorAll(
      `.${PASTE_HINT_CLASS}, #${PASTE_BTN_ID}, .gem-campaign-var-paste-btn`
    ).forEach((el) => el.remove());

    let undoBtn = null;
    if (showUndo) {
      undoBtn = dedupeUndoButtons(cluster);
      if (!undoBtn) {
        undoBtn = document.createElement('button');
        undoBtn.id = UNDO_BTN_ID;
        undoBtn.type = 'button';
        undoBtn.className = 'e-btn gem-campaign-var-undo-btn';
        undoBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          void runUndo();
        });
        cluster.appendChild(undoBtn);
      } else {
        undoBtn.className = 'e-btn gem-campaign-var-undo-btn';
        if (undoBtn.parentElement !== cluster) cluster.appendChild(undoBtn);
      }
      const undoFriendly = undoDisplayName(undoStored);
      const undoActionLabel = undoStored.action === 'apply-all' ? 'Set all languages to this value' : 'Paste';
      undoBtn.textContent = 'Undo';
      undoBtn.title = `Undo ${undoActionLabel} for “${undoFriendly}”`;
      undoBtn.setAttribute('aria-label', `Undo ${undoActionLabel} for ${undoFriendly}`);
      dedupeUndoButtons(cluster);
    } else {
      cluster.querySelectorAll(`#${UNDO_BTN_ID}, .gem-campaign-var-undo-btn`).forEach((el) => el.remove());
    }

    if (undoBtn) cluster.appendChild(undoBtn);
  }

  function isOverflowMenuAnchor(target) {
    if (!target || !openMenuAnchor) return false;
    if (target === openMenuAnchor) return true;
    return !!(target.closest && openMenuAnchor.contains && openMenuAnchor.contains(target));
  }

  function onDocumentClick(event) {
    if (!openMenu) return;
    const target = event.target;
    if (openMenu.contains(target) || isOverflowMenuAnchor(target)) return;
    closeMenu();
  }

  function onPanelClick(event) {
    const btn = event.target && event.target.closest && event.target.closest(`.${OVERFLOW_BTN_CLASS}`);
    if (!btn) return;
    const panel = findCampaignVariablesPanelFromNode(btn);
    if (!panel) return;
    event.preventDefault();
    event.stopPropagation();
    if (openMenu && openMenuAnchor === btn) {
      closeMenu();
      return;
    }
    const row = btn.closest(ROW_SELECTOR);
    const variableName = String(btn.dataset.gemVarName || getVariableNameFromRow(row) || '').trim();
    if (!variableName) return;
    openOverflowMenu(btn, variableName, getVariableLabelFromRow(row));
  }

  function teardownOverflowUi() {
    closeMenu();
    closeCompareModal();
    document.querySelectorAll(PANEL_SELECTOR).forEach((panel) => {
      panelQueryRoot(panel)
        .querySelectorAll(`.${ROW_MARK_CLASS}`)
        .forEach((row) => {
          const slot = row.querySelector('.gem-campaign-var-overflow-slot');
          if (slot) slot.remove();
          row.classList.remove(ROW_MARK_CLASS, ROW_MENU_OPEN_CLASS);
          row.removeAttribute(ROW_READY_ATTR);
        });
      const panelRoot = panelQueryRoot(panel);
      const header = panelRoot.querySelector('.e-section__header');
      removePasteUi(panelRoot, header);
    });
  }

  function onStyleSettingsPanelActive() {
    if (!toolsEnabled) return;
    bindAllCampaignVariablesPanels();
    void refreshPasteButtonsForOpenPanels();
    const api = gcv();
    if (api) api.refreshVisibleRowScan();
  }

  function onVariablesResetClick(event) {
    const reset =
      event.target && event.target.closest && event.target.closest('.variables-editor-reset');
    if (!reset) return;
    void blurActiveVariableField().then(() => refreshPasteButtonsForOpenPanels());
  }

  function boot() {
    if (booted) return;
    booted = true;

    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('click', onVariablesResetClick, true);

    ensureStyles();
    bindAllCampaignVariablesPanels();
    scheduleVariablesScan(null);

    if (typeof window.gemDomWatchSubscribe === 'function') {
      domWatchUnsub = window.gemDomWatchSubscribe((mutations) => {
        if (!window.gemDomWatchHasStructuralChange(mutations)) return;
        if (!mutationsAffectVariablesPanel(mutations)) return;
        scheduleVariablesScan(mutations);
      });
    }

    document.addEventListener('visibilitychange', scheduleTabActivePasteRefresh);
    window.addEventListener('focus', scheduleTabActivePasteRefresh);
    window.addEventListener('gem-campaign-variables-panel-active', onStyleSettingsPanelActive);
  }

  function shutdown() {
    if (!booted) return;
    booted = false;
    document.removeEventListener('click', onDocumentClick, true);
    document.removeEventListener('click', onVariablesResetClick, true);
    document.removeEventListener('visibilitychange', scheduleTabActivePasteRefresh);
    window.removeEventListener('focus', scheduleTabActivePasteRefresh);
    window.removeEventListener('gem-campaign-variables-panel-active', onStyleSettingsPanelActive);
    teardownOverflowUi();
  }

  function onStorageChanged(changes, areaName) {
    if (areaName === 'session' && (changes[SESSION_KEY] || changes[UNDO_SESSION_KEY])) {
      refreshPasteButton();
      return;
    }
    if (areaName === 'sync' && changes[GEM_STYLE_SETTINGS_VARIABLE_TOOLS_KEY]) {
      const next = changes[GEM_STYLE_SETTINGS_VARIABLE_TOOLS_KEY].newValue !== false;
      toolsEnabled = next;
      if (next) boot();
      else shutdown();
    }
  }

  function initFromSettings() {
    if (!chrome || !chrome.storage || !chrome.storage.sync) {
      toolsEnabled = true;
      boot();
      return;
    }
    chrome.storage.sync.get({ [GEM_STYLE_SETTINGS_VARIABLE_TOOLS_KEY]: true }, (res) => {
      if (chrome.runtime && chrome.runtime.lastError) {
        toolsEnabled = true;
        boot();
        return;
      }
      toolsEnabled = res[GEM_STYLE_SETTINGS_VARIABLE_TOOLS_KEY] !== false;
      if (toolsEnabled) boot();
    });
    try {
      chrome.storage.onChanged.addListener(onStorageChanged);
    } catch (_) {}
  }

  window.gemRefreshCampaignVariablePaste = function gemRefreshCampaignVariablePaste() {
    return refreshPasteButtonsForOpenPanels();
  };

  initFromSettings();
})();