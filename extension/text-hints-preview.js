// text-hints-preview.js — Text Hints overlay (↵ for <br>, dots for U+00A0) in desktop preview iframe
(function () {
  'use strict';

  const BUTTON_GROUP_SELECTOR = 'cb-campaign-preview .e-buttongroup';
  const ANCHOR_SELECTOR = 'cb-highlight-editables-switch';
  const OVERLAY_CONTAINER_ID = 'gem-text-hints-overlay-container';
  const STYLE_ID = 'gem-text-hints-styles';
  const PASTE_BIN_SELECTOR = '#mcepastebin';
  const NBSP_CHAR = '\u00A0';
  const STORAGE_PREVIEW_ENABLED_KEY = 'gemTextHintsPreviewEnabled';
  const STORAGE_OVERLAY_ACTIVE_KEY = 'gemTextHintsOverlayActive';

  const TEXT_HINTS_CSS = `
.gem-text-hint-br {
  position: absolute;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  box-sizing: border-box;
  transform-origin: top left;
  transform: scalex(0.75) translate(5px, 2px);
  font-size: 11px;
  line-height: 1;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
  font-weight: 600;
  color: rgba(157, 23, 77, 0.82);
  background: rgba(252, 231, 243, 0.94);
  border: 1px solid rgba(244, 114, 182, 0.55);
  border-radius: 3px;
  pointer-events: none;
  box-shadow: 0 1px 2px rgba(190, 24, 93, 0.14);
}

.gem-text-hint-nbsp {
  position: absolute;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  pointer-events: none;
  background: rgba(244, 114, 182, 0.72);
  box-shadow: 0 0 0 1px rgba(252, 231, 243, 0.95);
  transform: translate(-50%, -50%);
}
  `.trim();

  let isActive = false;
  let settingEnabled = true;
  let overlayContainer = null;
  let buttonEl = null;

  function loadSettings(callback) {
    chrome.storage.sync.get({
      [STORAGE_PREVIEW_ENABLED_KEY]: true,
      [STORAGE_OVERLAY_ACTIVE_KEY]: true,
    }, (result) => {
      settingEnabled = result[STORAGE_PREVIEW_ENABLED_KEY] !== false;
      const overlayActive = result[STORAGE_OVERLAY_ACTIVE_KEY] !== false;
      isActive = settingEnabled && overlayActive;
      if (callback) callback();
    });
  }

  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace !== 'sync') return;

    if (changes[STORAGE_PREVIEW_ENABLED_KEY]) {
      settingEnabled = changes[STORAGE_PREVIEW_ENABLED_KEY].newValue !== false;
      if (settingEnabled) {
        chrome.storage.sync.get({ [STORAGE_OVERLAY_ACTIVE_KEY]: true }, (result) => {
          const overlayOn = result[STORAGE_OVERLAY_ACTIVE_KEY] !== false;
          isActive = overlayOn;
          if (buttonEl) buttonEl.classList.toggle('e-btn-active', isActive);
          if (isActive) enable();
          else disable();
          syncMenuIndicators();
        });
      } else {
        if (isActive) disable();
        isActive = false;
        if (buttonEl) buttonEl.classList.remove('e-btn-active');
        syncMenuIndicators();
      }
    }

    if (changes[STORAGE_OVERLAY_ACTIVE_KEY] && settingEnabled) {
      isActive = changes[STORAGE_OVERLAY_ACTIVE_KEY].newValue !== false;
      if (buttonEl) buttonEl.classList.toggle('e-btn-active', isActive);
      if (isActive) enable();
      else disable();
      syncMenuIndicators();
    }
  });

  function syncMenuIndicators() {
    if (typeof window.gemSyncCompactEmailToolsFeatureMenuItems === 'function') {
      window.gemSyncCompactEmailToolsFeatureMenuItems();
    }
  }

  function injectButton() {
    const existing = document.getElementById('textHintsPreviewButton');
    if (existing && existing.isConnected) return;
    buttonEl = null;

    const anchor = document.querySelector(ANCHOR_SELECTOR);
    if (!anchor) return;

    const buttonGroup = anchor.closest('.e-buttongroup');
    if (!buttonGroup) return;

    const wrapper = document.createElement('e-tooltip');
    wrapper.setAttribute('placement', 'bottom');
    wrapper.setAttribute('content', 'Text Hints');
    wrapper.innerHTML =
      '<button id="textHintsPreviewButton" type="button" class="e-btn e-btn-onlyicon e-svgclickfix" aria-description="" aria-label="Text Hints">' +
        '<e-icon icon="list-add"><div aria-hidden="true" class="e-icon-wrapper"><div class="e-icon">&#61724;</div></div></e-icon>' +
      '</button>';

    const linkBtn = document.getElementById('linkHighlightPreviewButton');
    if (linkBtn && linkBtn.closest('e-tooltip')) {
      linkBtn.closest('e-tooltip').insertAdjacentElement('afterend', wrapper);
    } else {
      const altBtn = document.getElementById('altTextPreviewButton');
      if (altBtn && altBtn.closest('e-tooltip')) {
        altBtn.closest('e-tooltip').insertAdjacentElement('afterend', wrapper);
      } else {
        anchor.insertAdjacentElement('afterend', wrapper);
      }
    }

    buttonEl = wrapper.querySelector('#textHintsPreviewButton');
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
      window.gemWatchCampaignPreviewToolbarButton('textHintsPreviewButton', injectButton);
      return;
    }

    if (document.querySelector(BUTTON_GROUP_SELECTOR) && document.querySelector(ANCHOR_SELECTOR)) {
      injectButton();
    }
  }

  function toggle() {
    if (!settingEnabled) {
      try {
        chrome.storage.sync.set({ [STORAGE_PREVIEW_ENABLED_KEY]: true });
      } catch (_) {}
      return;
    }

    isActive = !isActive;

    if (buttonEl) {
      buttonEl.classList.toggle('e-btn-active', isActive);
    }

    if (isActive) {
      enable();
    } else {
      disable();
    }

    try {
      chrome.storage.sync.set({ [STORAGE_OVERLAY_ACTIVE_KEY]: isActive });
    } catch (_) {}

    syncMenuIndicators();
  }

  function enable() {
    if (window.gemPreviewOverlayScheduler) {
      window.gemPreviewOverlayScheduler.notifyActiveStateChanged();
    }
  }

  function disable() {
    clearOverlays();
    if (window.gemPreviewOverlayScheduler) {
      window.gemPreviewOverlayScheduler.notifyActiveStateChanged();
    }
  }

  function ensureOverlayStyles(doc) {
    if (!doc || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = TEXT_HINTS_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function removeOverlayStyles(doc) {
    if (!doc) return;
    const style = doc.getElementById(STYLE_ID);
    if (style) style.remove();
  }

  function ensureOverlayContainer(doc) {
    if (overlayContainer && overlayContainer.ownerDocument === doc && overlayContainer.isConnected) {
      return overlayContainer;
    }

    ensureOverlayStyles(doc);

    overlayContainer = doc.createElement('div');
    overlayContainer.id = OVERLAY_CONTAINER_ID;
    Object.assign(overlayContainer.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '999998',
    });

    doc.body.appendChild(overlayContainer);
    return overlayContainer;
  }

  function clearOverlays() {
    if (overlayContainer) {
      const doc = overlayContainer.ownerDocument;
      overlayContainer.remove();
      overlayContainer = null;
      if (doc) removeOverlayStyles(doc);
    }
  }

  function isGemElement(el) {
    if (!el) return false;
    if (el.id && el.id.startsWith('gem-')) return true;
    if (el.classList) {
      for (const cls of el.classList) {
        if (cls.startsWith('gem-')) return true;
      }
    }
    return false;
  }

  function isInsideGemOverlay(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    while (el) {
      if (el.id && el.id.startsWith('gem-')) return true;
      el = el.parentElement;
    }
    return false;
  }

  function shouldSkipTextHintContext(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return true;
    if (isGemElement(el)) return true;
    try {
      if (el.closest(PASTE_BIN_SELECTOR)) return true;
      if (el.closest('script, style, template, noscript')) return true;
      if (el.closest('span[e-token], .cbNonEditable')) return true;
    } catch (_) {
      return true;
    }
    return false;
  }

  function textNodeContainsNbsp(textNode) {
    const value = textNode.nodeValue;
    return !!(value && value.indexOf(NBSP_CHAR) !== -1);
  }

  function forEachNbspInTextNode(textNode, callback) {
    const value = textNode.nodeValue;
    if (!value) return;
    let idx = value.indexOf(NBSP_CHAR);
    while (idx !== -1) {
      callback(idx);
      idx = value.indexOf(NBSP_CHAR, idx + 1);
    }
  }

  function isWhitespaceOnlyBeforeOffset(textNode, offset) {
    const value = textNode.nodeValue;
    if (!value || offset <= 0) return true;
    for (let i = 0; i < offset; i += 1) {
      const ch = value[i];
      if (ch !== NBSP_CHAR && !/\s/.test(ch)) return false;
    }
    return true;
  }

  /** Previous non–whitespace-only sibling, or walk up through empty previous-sibling chains. */
  function findPreviousSignificantNode(node) {
    let current = node;
    while (current) {
      let prev = current.previousSibling;
      while (prev && isWhitespaceOnlyTextNode(prev)) {
        prev = prev.previousSibling;
      }
      if (prev) {
        if (
          prev.nodeType === Node.ELEMENT_NODE &&
          prev.tagName === 'BR' &&
          !isIgnorableBr(prev)
        ) {
          return 'br';
        }
        return 'other';
      }
      const parent = current.parentElement;
      if (!parent) return null;
      current = parent;
    }
    return null;
  }

  function textNodeFollowsLineBreak(textNode) {
    return findPreviousSignificantNode(textNode) === 'br';
  }

  function isWhitespaceOnlyAfterOffset(textNode, offset) {
    const value = textNode.nodeValue;
    if (!value) return true;
    for (let i = offset + 1; i < value.length; i += 1) {
      const ch = value[i];
      if (ch !== NBSP_CHAR && !/\s/.test(ch)) return false;
    }
    return true;
  }

  /** Next non–whitespace-only sibling, or walk up when this node is last in its parent. */
  function findNextSignificantNode(node) {
    let current = node;
    while (current) {
      let next = current.nextSibling;
      while (next && isWhitespaceOnlyTextNode(next)) {
        next = next.nextSibling;
      }
      if (next) {
        if (
          next.nodeType === Node.ELEMENT_NODE &&
          next.tagName === 'BR' &&
          !isIgnorableBr(next)
        ) {
          return 'br';
        }
        return 'other';
      }
      const parent = current.parentElement;
      if (!parent) return null;
      current = parent;
    }
    return null;
  }

  function nbspPrecedesLineBreak(textNode, offset) {
    if (!isWhitespaceOnlyAfterOffset(textNode, offset)) return false;
    return findNextSignificantNode(textNode) === 'br';
  }

  /** Skip nbsp glued to a <br> where the break already defines layout. */
  function shouldShowNbspHint(textNode, offset) {
    if (
      isWhitespaceOnlyBeforeOffset(textNode, offset) &&
      textNodeFollowsLineBreak(textNode)
    ) {
      return false;
    }
    if (nbspPrecedesLineBreak(textNode, offset)) {
      return false;
    }
    return true;
  }

  function getNbspMarkerPosition(range, textNode, offset) {
    try {
      range.setStart(textNode, offset);
      range.setEnd(textNode, Math.min(offset + 1, textNode.length));
      const rect = range.getBoundingClientRect();
      if (rect.width || rect.height) {
        return {
          left: rect.left + rect.width / 2,
          top: rect.top + rect.height / 2,
        };
      }
      range.collapse(true);
      const collapsed = range.getBoundingClientRect();
      if (collapsed.width || collapsed.height) {
        return {
          left: collapsed.left + collapsed.width / 2,
          top: collapsed.top + collapsed.height / 2,
        };
      }
    } catch (_) {}
    return null;
  }

  function createEditableHintWalkerFilter() {
    return {
      acceptNode(node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.tagName === 'BR') {
            return isIgnorableBr(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
          }
          return NodeFilter.FILTER_SKIP;
        }
        if (!node || node.nodeType !== Node.TEXT_NODE) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || shouldSkipTextHintContext(parent)) return NodeFilter.FILTER_REJECT;
        if (!textNodeContainsNbsp(node)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    };
  }

  function isIgnorableBr(br) {
    if (!br || br.tagName !== 'BR') return true;
    if (br.getAttribute('data-mce-bogus') === '1') return true;
    try {
      if (br.closest(PASTE_BIN_SELECTOR)) return true;
    } catch (_) {}
    if (isInsideGemOverlay(br)) return true;
    return false;
  }

  function isWhitespaceOnlyTextNode(node) {
    return (
      node &&
      node.nodeType === Node.TEXT_NODE &&
      !String(node.textContent || '').replace(/\s+/g, '').length
    );
  }

  /** Length of this <br>'s adjacent run (ignores whitespace-only text between breaks). */
  function countConsecutiveBrRunContaining(br) {
    let start = br;
    let prev = start.previousSibling;
    while (true) {
      while (prev && isWhitespaceOnlyTextNode(prev)) prev = prev.previousSibling;
      if (
        prev &&
        prev.nodeType === Node.ELEMENT_NODE &&
        prev.tagName === 'BR' &&
        !isIgnorableBr(prev)
      ) {
        start = prev;
        prev = start.previousSibling;
        continue;
      }
      break;
    }

    let count = 0;
    let node = start;
    while (node) {
      while (node && isWhitespaceOnlyTextNode(node)) node = node.nextSibling;
      if (node && node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
        if (isIgnorableBr(node)) {
          node = node.nextSibling;
          continue;
        }
        count += 1;
        node = node.nextSibling;
        continue;
      }
      break;
    }
    return count;
  }

  function shouldShowBrHint(br) {
    if (isIgnorableBr(br)) return false;
    return countConsecutiveBrRunContaining(br) === 1;
  }

  function getBrMarkerPosition(br, doc) {
    try {
      const range = doc.createRange();

      range.setStartAfter(br);
      range.collapse(true);
      let rect = range.getBoundingClientRect();

      if (!rect.width && !rect.height) {
        range.setStartBefore(br);
        range.collapse(false);
        rect = range.getBoundingClientRect();
        if (rect.width || rect.height) {
          return {
            left: rect.left,
            top: Math.max(0, rect.bottom - 13),
          };
        }
      } else {
        return {
          left: rect.left,
          top: rect.top,
        };
      }

      range.selectNode(br);
      rect = range.getBoundingClientRect();
      if (rect.width || rect.height) {
        return { left: rect.left, top: rect.top };
      }
    } catch (_) {}
    return null;
  }

  function getBrStableId(br) {
    if (!br._gemTextHintBrId) {
      br._gemTextHintBrId = 'gem-br-' + Math.random().toString(36).slice(2, 10);
    }
    return br._gemTextHintBrId;
  }

  function renderOverlays(iframe) {
    const doc = iframe.contentDocument;
    if (!doc || !doc.body) return;

    const win = iframe.contentWindow;
    if (!win) return;

    const container = ensureOverlayContainer(doc);
    container.innerHTML = '';

    const scrollX = win.scrollX || 0;
    const scrollY = win.scrollY || 0;
    const fragment = doc.createDocumentFragment();

    const editableRoots = doc.querySelectorAll('[e-editable]');
    const nbspRange = doc.createRange();
    const hintWalkerFilter = createEditableHintWalkerFilter();

    editableRoots.forEach((editableRoot) => {
      const hintWalker = doc.createTreeWalker(
        editableRoot,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        hintWalkerFilter
      );

      while (hintWalker.nextNode()) {
        const node = hintWalker.currentNode;

        if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
          const br = node;
          if (!shouldShowBrHint(br)) continue;

          const pos = getBrMarkerPosition(br, doc);
          if (!pos) continue;

          const marker = doc.createElement('span');
          marker.className = 'gem-text-hint-br';
          marker.setAttribute('data-gem-br-id', getBrStableId(br));
          marker.setAttribute('aria-hidden', 'true');
          marker.textContent = '\u21B5';
          Object.assign(marker.style, {
            position: 'absolute',
            left: (pos.left + scrollX) + 'px',
            top: (pos.top + scrollY) + 'px',
          });
          fragment.appendChild(marker);
          continue;
        }

        const textNode = node;
        forEachNbspInTextNode(textNode, (offset) => {
          if (!shouldShowNbspHint(textNode, offset)) return;
          const pos = getNbspMarkerPosition(nbspRange, textNode, offset);
          if (!pos) return;

          const dot = doc.createElement('span');
          dot.className = 'gem-text-hint-nbsp';
          dot.setAttribute('aria-hidden', 'true');
          Object.assign(dot.style, {
            position: 'absolute',
            left: (pos.left + scrollX) + 'px',
            top: (pos.top + scrollY) + 'px',
          });
          fragment.appendChild(dot);
        });
      }
    });

    container.appendChild(fragment);
  }

  if (window.gemPreviewOverlayScheduler) {
    window.gemPreviewOverlayScheduler.register('text-hints', {
      isEnabled() {
        return settingEnabled && isActive;
      },
      onRefresh(iframe) {
        renderOverlays(iframe);
      },
    });
  }

  loadSettings(() => {
    waitForButtonGroup();
    if (isActive) {
      enable();
    } else if (window.gemPreviewOverlayScheduler) {
      window.gemPreviewOverlayScheduler.notifyActiveStateChanged();
    }
  });

  window.gemToggleTextHintsPreview = function gemToggleTextHintsPreview() {
    toggle();
    return isActive;
  };

  window.gemIsTextHintsPreviewActive = function gemIsTextHintsPreviewActive() {
    return !!(settingEnabled && isActive);
  };
})();
