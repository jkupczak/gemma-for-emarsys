// gem-campaign-variables-editor.js — shared Style Settings / variables editor helpers (shadow DOM, visibility, rows)
(function () {
  'use strict';

  if (window.gemCampaignVariablesEditor) return;

  const PANEL_SELECTOR = 'cb-campaign-variables';
  const EDITOR_SELECTOR = 'vce-variables-editor';
  const ROW_SELECTOR = '.variable-editor-row';
  const BLOCK_PANEL_SELECTOR = 'cb-block-level-variable';
  const VARIABLES_TAB_ID = 'variablesEditorTab';
  const CAMPAIGN_NOT_EDITABLE_NOTICE = 'This campaign cannot be edited.';
  const ROW_IO_MARGIN = '280px 0px';

  /** @type {IntersectionObserver | null} */
  let rowIntersectionObserver = null;
  /** @type {Set<(row: Element) => void>} */
  const rowVisibleHandlers = new Set();
  /** @type {WeakSet<Element>} */
  const observedRows = new WeakSet();
  /** @type {WeakSet<DocumentFragment|Element>} */
  const boundPanelRoots = new WeakSet();

  function panelQueryRoot(panel) {
    return panel && panel.shadowRoot ? panel.shadowRoot : panel;
  }

  function forEachCampaignVariablesPanel(callback) {
    document.querySelectorAll(PANEL_SELECTOR).forEach((panel) => {
      if (!panel.isConnected) return;
      callback(panel, panelQueryRoot(panel));
    });
  }

  function cssEscapeIdentifier(value) {
    const raw = String(value || '');
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(raw);
    return raw.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) return true;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }

  function isStyleSettingsTabSelected() {
    const tab = document.getElementById(VARIABLES_TAB_ID);
    if (tab) {
      if (tab.hasAttribute('selected') || tab.getAttribute('aria-selected') === 'true') return true;
    }
    const navContent = document.querySelector('.e-verticalnav__content');
    if (navContent && navContent.querySelector(PANEL_SELECTOR)) return true;
    return false;
  }

  function isCampaignStyleSettingsPanelVisible() {
    const panel = document.querySelector(PANEL_SELECTOR);
    if (!panel || !panel.isConnected) return false;
    if (!isStyleSettingsTabSelected()) {
      const inNav = document.querySelector('.e-verticalnav__content cb-campaign-variables');
      if (!inNav) return false;
    }
    const hostVisible = isElementVisible(panel);
    const root = panelQueryRoot(panel);
    const editor = root && root.querySelector ? root.querySelector(EDITOR_SELECTOR) : null;
    return hostVisible && !!editor;
  }

  function isCampaignEmailEditable() {
    const notice = document.querySelector('cb-editing-state-notice');
    if (notice && (notice.textContent || '').includes(CAMPAIGN_NOT_EDITABLE_NOTICE)) {
      return false;
    }
    return true;
  }

  function findCampaignPanelFromNode(node) {
    if (!node) return null;
    const rootNode = typeof node.getRootNode === 'function' ? node.getRootNode() : document;
    const host = rootNode && rootNode.host;
    if (host && host.matches && host.matches(PANEL_SELECTOR)) return host;
    return node.closest ? node.closest(PANEL_SELECTOR) : null;
  }

  function isVariablesEditorRow(el) {
    if (!el || el.nodeType !== 1 || !el.matches) return false;
    if (!el.matches(ROW_SELECTOR)) return false;
    if (!el.closest(EDITOR_SELECTOR)) return false;
    if (el.closest(BLOCK_PANEL_SELECTOR)) return false;
    return !!findCampaignPanelFromNode(el);
  }

  function findVariablesRowFromTarget(target) {
    if (!target || !target.closest) return null;
    const row = target.closest(ROW_SELECTOR);
    if (!isVariablesEditorRow(row)) return null;
    return row;
  }

  function readVariableSelectLabelFromDom(variableName) {
    const inputId = 'variables-editor-input-' + String(variableName || '').trim();
    const escapedId = cssEscapeIdentifier(inputId);
    let found = '';

    forEachCampaignVariablesPanel((_panel, root) => {
      if (found) return;
      const nativeSelect =
        root.querySelector('select#' + escapedId) || root.querySelector('select[id="' + inputId + '"]');
      if (nativeSelect && nativeSelect.options && nativeSelect.selectedIndex >= 0) {
        const label = nativeSelect.options[nativeSelect.selectedIndex].textContent;
        if (label && String(label).trim()) found = String(label).trim();
        return;
      }
      const eSelect =
        root.querySelector('e-select#' + escapedId) ||
        root.querySelector('#' + escapedId + ' e-select') ||
        root.querySelector('[id="' + inputId + '"] e-select');
      if (!eSelect || !eSelect.querySelectorAll) return;
      eSelect.querySelectorAll('e-select-option').forEach((opt) => {
        if (found) return;
        const isSelected =
          opt.hasAttribute('selected') ||
          opt.getAttribute('selected') === 'true' ||
          opt.getAttribute('selected') === '';
        if (!isSelected) return;
        const text = (opt.textContent || '').trim();
        if (text) found = text;
      });
    });

    return found;
  }

  function ensureRowIntersectionObserver() {
    if (rowIntersectionObserver) return rowIntersectionObserver;
    rowIntersectionObserver = new IntersectionObserver(
      (entries) => {
        if (!isCampaignStyleSettingsPanelVisible()) return;
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const row = entry.target;
          rowVisibleHandlers.forEach((handler) => {
            try {
              handler(row);
            } catch (_) {}
          });
        });
      },
      { root: null, rootMargin: ROW_IO_MARGIN, threshold: 0 }
    );
    return rowIntersectionObserver;
  }

  function observeVariableRow(row) {
    if (!row || observedRows.has(row)) return;
    observedRows.add(row);
    ensureRowIntersectionObserver().observe(row);
  }

  function scanVariableRowsInRoot(root) {
    if (!root || !isCampaignStyleSettingsPanelVisible()) return;
    if (typeof root.querySelectorAll !== 'function') return;
    root.querySelectorAll(ROW_SELECTOR).forEach(observeVariableRow);
  }

  function subscribeVisibleVariableRows(handler) {
    if (typeof handler !== 'function') return function () {};
    rowVisibleHandlers.add(handler);
    if (isCampaignStyleSettingsPanelVisible()) {
      forEachCampaignVariablesPanel((_panel, root) => scanVariableRowsInRoot(root));
    }
    return function unsubscribe() {
      rowVisibleHandlers.delete(handler);
    };
  }

  function bindPanelInteractionRoot(root, handlers) {
    if (!root || boundPanelRoots.has(root)) return;
    boundPanelRoots.add(root);
    if (handlers.onMouseOver) root.addEventListener('mouseover', handlers.onMouseOver, true);
    if (handlers.onMouseOut) root.addEventListener('mouseout', handlers.onMouseOut, true);
    if (handlers.onFocusIn) root.addEventListener('focusin', handlers.onFocusIn, true);
    if (handlers.onFocusOut) root.addEventListener('focusout', handlers.onFocusOut, true);
    if (handlers.onClick) root.addEventListener('click', handlers.onClick, true);
    scanVariableRowsInRoot(root);
  }

  function refreshVisibleRowScan() {
    if (!isCampaignStyleSettingsPanelVisible()) return;
    forEachCampaignVariablesPanel((_panel, root) => scanVariableRowsInRoot(root));
  }

  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!target || !target.closest) return;
      if (!target.closest('#' + VARIABLES_TAB_ID)) return;
      requestAnimationFrame(() => {
        refreshVisibleRowScan();
        try {
          window.dispatchEvent(new CustomEvent('gem-campaign-variables-panel-active'));
        } catch (_) {}
      });
    },
    true
  );

  window.gemCampaignVariablesEditor = {
    PANEL_SELECTOR: PANEL_SELECTOR,
    EDITOR_SELECTOR: EDITOR_SELECTOR,
    ROW_SELECTOR: ROW_SELECTOR,
    BLOCK_PANEL_SELECTOR: BLOCK_PANEL_SELECTOR,
    panelQueryRoot: panelQueryRoot,
    forEachCampaignVariablesPanel: forEachCampaignVariablesPanel,
    cssEscapeIdentifier: cssEscapeIdentifier,
    isCampaignStyleSettingsPanelVisible: isCampaignStyleSettingsPanelVisible,
    isCampaignEmailEditable: isCampaignEmailEditable,
    findCampaignPanelFromNode: findCampaignPanelFromNode,
    isVariablesEditorRow: isVariablesEditorRow,
    findVariablesRowFromTarget: findVariablesRowFromTarget,
    readVariableSelectLabelFromDom: readVariableSelectLabelFromDom,
    subscribeVisibleVariableRows: subscribeVisibleVariableRows,
    bindPanelInteractionRoot: bindPanelInteractionRoot,
    refreshVisibleRowScan: refreshVisibleRowScan,
    scanVariableRowsInRoot: scanVariableRowsInRoot,
  };
})();