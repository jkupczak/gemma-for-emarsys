console.log('[Gem] inline-image-alt-editor.js loaded');

(function () {
  'use strict';

  const DESKTOP_IFRAME_SELECTOR = 'iframe.e-contentblocks-preview__iframe-desktop';
  const TOKEN_MENU_OPEN_SELECTOR = '.gem-snippet-context-menu--open';
  // The token menu, plus the row menu and shortcut picker it opens.
  const TOKEN_MENU_PARTS_SELECTOR =
    '.gem-snippet-context-menu, .gem-overflow-menu--floating, .gem-shortcut-picker';
  const IMAGE_PROPS_BTN_SELECTOR = 'button[image-toolbar-button="image-properties-plugin"]';
  const POLL_IDLE_MS = 220;
  const POLL_ACTIVE_MS = 120;
  const INPUT_MIN_WIDTH_PX = 200;
  const INPUT_MAX_WIDTH_PX = 620;
  const OVERLAY_VERTICAL_OFFSET_PX = 40;

  let session = null;
  let pollTimer = null;
  let pollIntervalMs = POLL_IDLE_MS;
  let ui = null;
  let imageRing = null;
  let eslSession = null;
  let iframeListeners = new WeakMap();
  let pointerInsideOverlay = false;
  let refocusAfterTokenMenu = false;
  // Image whose editor was just closed. Stays closed until it is clicked again.
  let dismissedIdentity = null;
  let lastImagePointer = { identity: null, at: 0 };
  let positionFrame = null;
  let endSessionChain = Promise.resolve();

  function domUtils() {
    return window.gemFindReplaceDom || null;
  }

  function getDesktopPreviewIframe() {
    const iframe = document.querySelector(DESKTOP_IFRAME_SELECTOR);
    if (!iframe || iframe.classList.contains('iframe-duplicate')) return null;
    if (iframe.closest('.gem-iframe-wrapper')) return null;
    return iframe;
  }

  function getPreviewDocument() {
    const iframe = getDesktopPreviewIframe();
    if (!iframe) return null;
    try {
      return iframe.contentDocument || iframe.contentWindow?.document || null;
    } catch (_) {
      return null;
    }
  }

  function isImageToolbarAvailable() {
    const btn = document.querySelector(IMAGE_PROPS_BTN_SELECTOR);
    if (!btn || !btn.isConnected) return false;
    if (btn.disabled || btn.hasAttribute('disabled') || btn.classList.contains('e-btn-disabled')) {
      return false;
    }
    const rect = btn.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  function isImagePropertiesDialogOpen() {
    const dialogs = document.querySelectorAll('.e-dialog__container');
    for (let i = dialogs.length - 1; i >= 0; i -= 1) {
      const dialog = dialogs[i];
      const titleEl = dialog.querySelector('.e-dialog__title, h2, .dialog-title');
      const title = String(titleEl?.textContent || '').trim().toLowerCase();
      if (title.includes('image properties')) return true;
    }
    const altInput = document.querySelector(
      'input.e-input[placeholder="Image alternative text"]'
    );
    if (altInput && altInput.offsetParent) return true;
    return false;
  }

  function resolveBlockId(img) {
    const utils = domUtils();
    if (utils && typeof utils.resolveLiveEditableBlockId === 'function') {
      return utils.resolveLiveEditableBlockId(img);
    }
    try {
      const own = img.getAttribute('e-block-id');
      if (own) return own;
      const block = img.closest && img.closest('[e-block-id]');
      return block ? block.getAttribute('e-block-id') : null;
    } catch (_) {
      return null;
    }
  }

  function imgIdentity(img) {
    if (!img) return '';
    const e = img.getAttribute('e-editable') || '';
    const blockId = resolveBlockId(img) || '';
    return `${blockId}:${e}`;
  }

  // On click, Emarsys stamps the image's ids onto its image toolbar buttons. Use those
  // rather than the selection borders: hovering a block adds a border of its own.
  function resolveSelectedEditableImage(doc) {
    if (!doc || !isImageToolbarAvailable()) return null;
    const btn = document.querySelector(IMAGE_PROPS_BTN_SELECTOR);
    const editableId = btn.getAttribute('editable-id');
    const blockId = btn.getAttribute('block-id');
    if (!editableId) return null;

    const matches = Array.from(doc.querySelectorAll('img[e-editable]')).filter(
      (img) =>
        img.getAttribute('e-editable') === editableId &&
        (!blockId || img.getAttribute('e-block-id') === blockId)
    );
    return matches.length === 1 ? matches[0] : null;
  }

  function joinLines(text) {
    return String(text == null ? '' : text).replace(/\s*[\r\n]+\s*/g, ' ');
  }

  function ensureUi() {
    if (ui && ui.isConnected) return ui;

    ui = document.createElement('div');
    ui.id = 'gem-inline-image-alt-editor';
    ui.className = 'gem-inline-image-alt-editor';
    ui.hidden = true;
    ui.setAttribute('role', 'dialog');
    ui.setAttribute('aria-label', 'Image alternative text');
    ui.innerHTML =
      '<div class="gem-inline-image-alt-editor__input-wrap">' +
        '<textarea rows="1" class="gem-inline-image-alt-editor__input e-input" autocomplete="off" spellcheck="true"></textarea>' +
      '</div>' +
      '<div class="gem-inline-image-alt-editor__validator e-field" data-gem-inline-alt-validator hidden></div>';

    imageRing = document.createElement('div');
    imageRing.className = 'gem-inline-image-alt-editor__image-ring';
    imageRing.hidden = true;

    document.body.appendChild(imageRing);
    document.body.appendChild(ui);

    const input = ui.querySelector('.gem-inline-image-alt-editor__input');
    input.placeholder = '(no alt text)';

    // The field wraps, but ALT is one line. execCommand keeps the paste undoable.
    input.addEventListener('paste', (event) => {
      const text = event.clipboardData ? event.clipboardData.getData('text/plain') : '';
      if (!/[\r\n]/.test(text)) return;
      event.preventDefault();
      document.execCommand('insertText', false, joinLines(text).trim());
    });

    input.addEventListener('input', () => {
      if (!session) return;
      // Line breaks can still arrive another way, such as dropped text.
      if (input.value.includes('\n')) {
        const caret = joinLines(input.value.slice(0, input.selectionEnd)).length;
        input.value = joinLines(input.value);
        input.setSelectionRange(caret, caret);
      }
      setPendingAlt(input.value);
    });

    input.addEventListener('blur', () => {
      if (!session || pointerInsideOverlay) return;
      if (isTokenMenuOpen()) {
        refocusAfterTokenMenu = true;
        return;
      }
      const active = session;
      setTimeout(() => {
        // Switching windows or tabs blurs the input but leaves it active: keep editing.
        if (session !== active || isOurInputFocused()) return;
        queueEndSession({ commit: true, reason: 'blur' });
      }, 0);
    });

    input.addEventListener('keydown', (event) => {
      if (!session) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        queueEndSession({ commit: true, reason: 'enter' });
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        queueEndSession({ commit: false, reason: 'escape' });
      }
    });

    ui.addEventListener(
      'mousedown',
      (event) => {
        pointerInsideOverlay = true;
        setTimeout(() => { pointerInsideOverlay = false; }, 0);
        event.stopPropagation();
      },
      true
    );

    return ui;
  }

  let widthMeasureProbe = null;

  function measureInputTextWidth(input, text) {
    if (!input) return INPUT_MIN_WIDTH_PX;
    if (!widthMeasureProbe) {
      widthMeasureProbe = document.createElement('span');
      widthMeasureProbe.className = 'gem-inline-image-alt-editor__width-probe';
      document.body.appendChild(widthMeasureProbe);
    }

    const probe = widthMeasureProbe;
    const styles = window.getComputedStyle(input);
    probe.style.font = styles.font;
    probe.style.letterSpacing = styles.letterSpacing;
    probe.style.padding = styles.padding;
    probe.style.border = styles.border;
    probe.style.boxSizing = styles.boxSizing;
    probe.textContent = text || '\u00a0';

    const measured = Math.ceil(probe.getBoundingClientRect().width);
    return Math.max(
      INPUT_MIN_WIDTH_PX,
      Math.min(INPUT_MAX_WIDTH_PX, measured || INPUT_MIN_WIDTH_PX)
    );
  }

  function inputWrapHorizontalPaddingPx(wrap) {
    if (!wrap) return 0;
    const styles = window.getComputedStyle(wrap);
    return (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0);
  }

  function syncInputWidth() {
    if (!ui) return;
    const input = ui.querySelector('.gem-inline-image-alt-editor__input');
    const wrap = ui.querySelector('.gem-inline-image-alt-editor__input-wrap');
    if (!input || !wrap) return;

    const raw =
      input.value != null && input.value !== ''
        ? input.value
        : input.placeholder || '(no alt text)';
    const width = measureInputTextWidth(input, raw);
    const padX = inputWrapHorizontalPaddingPx(wrap);

    // Wrap is border-box; width is the input field plus horizontal padding.
    wrap.style.width = `${width + padX}px`;
    input.style.width = '';
    input.style.maxWidth = '';
  }

  function altWasModified(active = session) {
    if (!active) return false;
    return String(active.currentAlt || '') !== String(active.startAlt || '');
  }

  function maybeMountEslValidator() {
    if (!session || session.eslMounted || !altWasModified()) return;
    const input = ui && ui.querySelector('.gem-inline-image-alt-editor__input');
    const host = ui && ui.querySelector('[data-gem-inline-alt-validator]');
    if (!input || !host) return;
    session.eslMounted = true;
    host.hidden = false;
    mountEslValidator(input, host);
  }

  function mountEslValidator(input, host) {
    if (!host || !input) return;

    destroyEslValidator();

    if (typeof window.gemMountEslValidator === 'function') {
      eslSession = window.gemMountEslValidator({
        id: 'image-alt-text',
        host,
        lockSubmitOnWaiting: false,
        getSubmitButtons() {
          return [];
        },
        getVisibilityRoot() {
          return ui;
        },
        getAnchor() {
          return input;
        },
        getText() {
          return input.value || '';
        },
      });
      return;
    }

    if (typeof window.gemMountImageAltTextValidator === 'function') {
      window.gemMountImageAltTextValidator(host);
    }
  }

  function destroyEslValidator() {
    if (eslSession && typeof eslSession.destroy === 'function') {
      try {
        eslSession.destroy();
      } catch (_) {}
    }
    eslSession = null;
    const host = ui && ui.querySelector('[data-gem-inline-alt-validator]');
    if (host) {
      host.hidden = true;
      host.removeAttribute('data-gem-esl-validator-host');
    }
  }

  function selectedLanguage() {
    try {
      if (typeof window.gemGetSelectedLanguageValue === 'function') {
        return window.gemGetSelectedLanguageValue() || null;
      }
    } catch (_) {}
    return null;
  }

  // Typing only updates our own input. Nothing reaches the email until commit,
  // because a store update reloads the preview.
  function setPendingAlt(alt) {
    if (!session) return;
    const value = alt == null ? '' : String(alt);
    session.currentAlt = value;
    const input = ui && ui.querySelector('.gem-inline-image-alt-editor__input');
    if (input && input.value !== value) input.value = value;
    maybeMountEslValidator();
    syncInputWidth();
    requestPositionUpdate();
  }

  function requestPositionUpdate() {
    if (!session) return;
    if (positionFrame != null) return;
    positionFrame = requestAnimationFrame(() => {
      positionFrame = null;
      if (session) positionUi();
    });
  }

  function cancelPositionUpdate() {
    if (positionFrame == null) return;
    try {
      cancelAnimationFrame(positionFrame);
    } catch (_) {}
    positionFrame = null;
  }

  function bindPositionTracking(doc) {
    if (!doc || !session) return;
    if (session.positionBoundDoc === doc) return;
    session.positionBoundDoc = doc;
    const win = doc.defaultView;
    const onMove = () => requestPositionUpdate();
    try {
      if (win) {
        win.addEventListener('scroll', onMove, { passive: true, capture: true });
        win.addEventListener('resize', onMove, { passive: true });
      }
      window.addEventListener('scroll', onMove, { passive: true, capture: true });
      window.addEventListener('resize', onMove, { passive: true });
    } catch (_) {}
    session.positionCleanup = () => {
      try {
        if (win) {
          win.removeEventListener('scroll', onMove, true);
          win.removeEventListener('resize', onMove);
        }
        window.removeEventListener('scroll', onMove, true);
        window.removeEventListener('resize', onMove);
      } catch (_) {}
    };
  }

  function unbindPositionTracking(activeSession) {
    const s = activeSession || session;
    if (!s || typeof s.positionCleanup !== 'function') return;
    try {
      s.positionCleanup();
    } catch (_) {}
    s.positionCleanup = null;
    s.positionBoundDoc = null;
  }

  function resolveSessionImage(active) {
    const s = active || session;
    if (!s) return null;
    if (s.img && s.img.isConnected && s.img.ownerDocument === s.doc) return s.img;
    if (!s.doc || !s.eEditable) return s.img;
    try {
      const candidates = s.doc.querySelectorAll(
        `[e-editable="${CSS.escape(String(s.eEditable))}"]`
      );
      if (candidates.length === 1) return candidates[0];
      if (s.blockId) {
        const idOf = (el) => {
          const block = el.closest('[e-block-id]');
          return block ? block.getAttribute('e-block-id') : null;
        };
        const match = Array.from(candidates).find((el) => idOf(el) === s.blockId);
        if (match) return match;
      }
      return s.img;
    } catch (_) {
      return s.img;
    }
  }

  function positionUi() {
    if (!session || !ui) return;
    const img = resolveSessionImage(session);
    // While the preview reloads the image has no real position. Stay put.
    if (!img || !img.isConnected || img.ownerDocument !== getPreviewDocument()) return;
    session.img = img;
    const iframe = getDesktopPreviewIframe();
    if (!iframe) return;

    let iframeRect;
    let imgRect;
    try {
      iframeRect = iframe.getBoundingClientRect();
      imgRect = img.getBoundingClientRect();
    } catch (_) {
      return;
    }

    if (!imgRect.width && !imgRect.height) return;

    const centerX = iframeRect.left + imgRect.left + imgRect.width / 2;
    const centerY = iframeRect.top + imgRect.top + imgRect.height / 2;

    ui.hidden = false;
    ui.style.width = '';
    syncInputWidth();
    ui.style.left = `${centerX}px`;
    ui.style.top = `${centerY + OVERLAY_VERTICAL_OFFSET_PX}px`;

    if (imageRing) {
      imageRing.hidden = false;
      imageRing.style.left = `${iframeRect.left + imgRect.left}px`;
      imageRing.style.top = `${iframeRect.top + imgRect.top}px`;
      imageRing.style.width = `${imgRect.width}px`;
      imageRing.style.height = `${imgRect.height}px`;
    }
  }

  // The preview can be re-rendered into a new document mid-edit.
  function rebindSessionDocument(doc) {
    detachIframeListeners(session.doc);
    unbindPositionTracking(session);
    session.doc = doc;
    session.iframe = getDesktopPreviewIframe();
    attachIframeListeners(doc);
    bindPositionTracking(doc);
    requestPositionUpdate();
  }

  function attachIframeListeners(doc) {
    if (!doc || iframeListeners.has(doc)) return;
    const onKeyDown = (event) => handlePreviewKeyDown(event, doc);
    const onPointerDown = (event) => {
      if (!session) return;
      if (event && event.isTrusted === false) return;
      if (ui && ui.contains(event.target)) return;
      const clickedImg = imageFromPreviewPointer(event);
      if (clickedImg && clickedImg === session.img) return;
      queueEndSession({
        commit: true,
        reason: clickedImg ? 'click-other-image' : 'click-outside-preview',
      });
    };
    const onPaste = (event) => handlePreviewPaste(event, doc);
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('mousedown', onPointerDown, true);
    doc.addEventListener('paste', onPaste, true);
    iframeListeners.set(doc, { onKeyDown, onPointerDown, onPaste });
  }

  function detachIframeListeners(doc) {
    const rec = iframeListeners.get(doc);
    if (!rec) return;
    try {
      doc.removeEventListener('keydown', rec.onKeyDown, true);
      doc.removeEventListener('mousedown', rec.onPointerDown, true);
      if (rec.onPaste) doc.removeEventListener('paste', rec.onPaste, true);
    } catch (_) {}
    iframeListeners.delete(doc);
  }

  function isOurInputFocused() {
    const input = ui && ui.querySelector('.gem-inline-image-alt-editor__input');
    return !!(input && document.activeElement === input);
  }

  function isTokenMenuOpen() {
    return !!document.querySelector(TOKEN_MENU_OPEN_SELECTOR);
  }

  function focusInlineAltInput() {
    const input = ui && ui.querySelector('.gem-inline-image-alt-editor__input');
    if (!input || !session || isOurInputFocused()) return;
    try {
      input.focus({ preventScroll: true });
    } catch (_) {
      try {
        input.focus();
      } catch (_) {}
    }
    try {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    } catch (_) {}
  }

  function isPreviewFocusContext() {
    const iframe = getDesktopPreviewIframe();
    if (!iframe) return false;
    if (document.activeElement === iframe) return true;
    if (isOurInputFocused()) return true;
    try {
      const doc = getPreviewDocument();
      if (!doc) return false;
      const ae = doc.activeElement;
      if (!ae || ae === doc.body) return true;
      if (ae.tagName === 'IMG' && ae.hasAttribute('e-editable')) return true;
    } catch (_) {}
    return false;
  }

  function handlePreviewKeyDown(event, doc) {
    if (!session || session.doc !== doc) return;
    if (!isOurInputFocused()) {
      if (event.metaKey || event.ctrlKey) {
        if (event.key === 'v' || event.key === 'V') {
          if (event.shiftKey) return;
          event.preventDefault();
          event.stopPropagation();
          void pasteFromSystemClipboardAsync();
          return;
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        queueEndSession({ commit: false, reason: 'escape-preview' });
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        queueEndSession({ commit: true, reason: 'enter-preview' });
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        event.stopPropagation();
        const next = String(session.currentAlt || '').slice(0, -1);
        setPendingAlt(next);
        focusInlineAltInput();
        return;
      }
      if (event.key === 'Delete') {
        event.preventDefault();
        event.stopPropagation();
        const next = String(session.currentAlt || '').slice(0, -1);
        setPendingAlt(next);
        focusInlineAltInput();
        return;
      }
      if (event.key && event.key.length === 1 && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        setPendingAlt(String(session.currentAlt || '') + event.key);
        focusInlineAltInput();
      }
    }
  }

  function applyPastedPlainText(text) {
    if (!session) return;
    // ALT is one line. Nothing to paste (e.g. a copied image) must not wipe the current text.
    const normalized = joinLines(text).trim();
    if (!normalized) return;
    setPendingAlt(normalized);
    focusInlineAltInput();
  }

  async function pasteFromSystemClipboardAsync() {
    if (!session) return;
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') return;
      const text = await navigator.clipboard.readText();
      applyPastedPlainText(text);
    } catch (_) {}
  }

  function pastePlainReplaceAll(event) {
    if (!session) return;
    let text = '';
    const clipboard = event && event.clipboardData;
    if (clipboard) {
      text = clipboard.getData('text/plain');
      if (text == null || text === '') text = clipboard.getData('text');
    }
    if (!text && event && event.type === 'keydown') {
      void pasteFromSystemClipboardAsync();
      return;
    }
    applyPastedPlainText(text);
  }

  function handlePreviewPaste(event, doc) {
    if (!session || session.doc !== doc) return;
    if (isOurInputFocused()) return;
    event.preventDefault();
    event.stopPropagation();
    pastePlainReplaceAll(event);
  }

  function handleParentPaste(event) {
    if (!session || isOurInputFocused() || isTokenMenuOpen()) return;
    if (!isPreviewFocusContext() && document.activeElement !== getDesktopPreviewIframe()) return;
    event.preventDefault();
    event.stopPropagation();
    pastePlainReplaceAll(event);
  }

  function handleParentKeyDownForPaste(event) {
    if (!session || isOurInputFocused() || isTokenMenuOpen()) return;
    if (!event.metaKey && !event.ctrlKey) return;
    if (event.key !== 'v' && event.key !== 'V') return;
    if (event.shiftKey) return;

    const iframe = getDesktopPreviewIframe();
    const ae = document.activeElement;
    const focusInPreview =
      ae === iframe ||
      isPreviewFocusContext() ||
      !!(iframe && ae && iframe.contains && iframe.contains(ae));

    if (!focusInPreview && ae !== document.body) return;

    event.preventDefault();
    event.stopPropagation();
    void pasteFromSystemClipboardAsync();
  }

  function suspendClassicAltPreview(img) {
    if (typeof window.gemSuppressAltTextPreviewForInlineImage === 'function') {
      window.gemSuppressAltTextPreviewForInlineImage(img);
    } else if (typeof window.gemSuspendAltTextPreviewForInlineEditor === 'function') {
      window.gemSuspendAltTextPreviewForInlineEditor();
    }
  }

  function resumeClassicAltPreview() {
    if (typeof window.gemClearAltTextPreviewInlineImageSuppress === 'function') {
      window.gemClearAltTextPreviewInlineImageSuppress();
    } else if (typeof window.gemResumeAltTextPreviewAfterInlineEditor === 'function') {
      window.gemResumeAltTextPreviewAfterInlineEditor();
    }
  }

  function setPollInterval(ms) {
    if (pollIntervalMs === ms && pollTimer) return;
    pollIntervalMs = ms;
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = setInterval(pollSelection, pollIntervalMs);
  }

  function queueEndSession(options) {
    endSessionChain = endSessionChain.then(() => endSession(options)).catch(() => {});
    return endSessionChain;
  }

  async function startSession(img) {
    await endSessionChain;

    // A commit may have reloaded the preview while we waited.
    const doc = getPreviewDocument();
    const iframe = getDesktopPreviewIframe();
    if (!img || !img.isConnected || !doc || !iframe || img.ownerDocument !== doc) return;

    const id = imgIdentity(img);
    if (session && session.identity === id) {
      requestPositionUpdate();
      return;
    }

    if (session) {
      await queueEndSession({ commit: true, reason: 'switch-image' });
    }

    if (isImagePropertiesDialogOpen()) return;

    ensureUi();
    suspendClassicAltPreview(img);

    const startAlt = String(img.getAttribute('alt') || '');
    const eEditable = img.getAttribute('e-editable') || '';
    const blockId = resolveBlockId(img) || '';

    session = {
      img,
      doc,
      iframe,
      identity: id,
      eEditable,
      blockId,
      lang: selectedLanguage(),
      startAlt,
      currentAlt: startAlt,
      eslMounted: false,
    };

    const input = ui.querySelector('.gem-inline-image-alt-editor__input');
    const validatorHost = ui.querySelector('[data-gem-inline-alt-validator]');
    input.value = startAlt;
    syncInputWidth();
    requestAnimationFrame(() => syncInputWidth());
    if (validatorHost) validatorHost.hidden = true;
    destroyEslValidator();

    attachIframeListeners(doc);
    bindPositionTracking(doc);
    setPollInterval(POLL_ACTIVE_MS);
    requestPositionUpdate();
  }

  const REOPEN_AFTER = ['switch-image', 'image-properties-open', 'language-switch', 'image-gone'];

  async function endSession(options = {}) {
    const { commit = true, reason = 'unknown' } = options;
    const active = session;
    if (!active) return;

    session = null;
    refocusAfterTokenMenu = false;

    const justClickedImage =
      lastImagePointer.identity === active.identity && Date.now() - lastImagePointer.at < 300;
    dismissedIdentity =
      REOPEN_AFTER.includes(reason) || justClickedImage ? null : active.identity;

    // Close first so the overlay is gone before the commit reloads the preview.
    cancelPositionUpdate();
    unbindPositionTracking(active);
    detachIframeListeners(active.doc);
    destroyEslValidator();
    if (ui) ui.hidden = true;
    if (imageRing) imageRing.hidden = true;
    setPollInterval(POLL_IDLE_MS);

    const utils = domUtils();
    if (commit && altWasModified(active) && utils && typeof utils.persistImageAltChange === 'function') {
      // After a language switch the preview shows another language's image.
      const switched = reason === 'language-switch';
      const img = switched ? active.img : resolveSessionImage(active);
      try {
        await utils.persistImageAltChange(active.doc, img, active.currentAlt, {
          updateIframe: !switched,
          target: { eEditable: active.eEditable, blockId: active.blockId, lang: active.lang },
        });
      } catch (_) {}
    }

    resumeClassicAltPreview();

    if (reason === 'escape' || reason === 'escape-preview') {
      try {
        if (active.img && active.img.blur) active.img.blur();
        active.doc.body?.focus?.({ preventScroll: true });
      } catch (_) {}
    }
  }

  function imageFromPreviewEventTarget(target) {
    if (!target) return null;
    const doc = target.ownerDocument;
    if (!doc) return null;
    let el = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement;
    while (el && el !== doc && el !== doc.documentElement) {
      if (el.tagName === 'IMG' && el.hasAttribute('e-editable')) return el;
      el = el.parentElement;
    }
    return null;
  }

  // Emarsys draws selection borders over the image, so also look underneath.
  function imageFromPreviewPointer(event) {
    const direct = imageFromPreviewEventTarget(event.target);
    if (direct) return direct;
    try {
      const doc = event.target.ownerDocument || event.target;
      return (
        doc
          .elementsFromPoint(event.clientX, event.clientY)
          .find((el) => el.tagName === 'IMG' && el.hasAttribute('e-editable')) || null
      );
    } catch (_) {
      return null;
    }
  }

  function onPreviewImagePointer(event) {
    if (event.isTrusted === false) return;
    const img = imageFromPreviewPointer(event);
    if (!img) return;
    lastImagePointer = { identity: imgIdentity(img), at: Date.now() };
    if (dismissedIdentity === lastImagePointer.identity) dismissedIdentity = null;
  }

  function onDocumentPointerDown(event) {
    if (!session) return;
    if (event && event.isTrusted === false) return;
    if (isImagePropertiesDialogOpen()) {
      queueEndSession({ commit: true, reason: 'image-properties-open' });
      return;
    }

    const target = event.target;
    const iframe = getDesktopPreviewIframe();
    if (
      ui &&
      (ui === target || ui.contains(target) || (target && target.closest && target.closest('#gem-inline-image-alt-editor')))
    ) {
      return;
    }

    if (iframe && target === iframe) return;
    if (isTokenMenuOpen() && target && target.closest && target.closest(TOKEN_MENU_PARTS_SELECTOR)) return;

    queueEndSession({ commit: true, reason: 'click-outside' });
  }

  let pollRunning = false;

  function pollSelection() {
    if (pollRunning) return;
    pollRunning = true;
    try {
      if (isImagePropertiesDialogOpen()) {
        if (session) queueEndSession({ commit: true, reason: 'image-properties-open' });
        return;
      }

      const doc = getPreviewDocument();
      if (!doc) {
        if (session) queueEndSession({ commit: true, reason: 'no-preview' });
        return;
      }

      if (session) {
        const lang = selectedLanguage();
        if (session.lang && lang && lang !== session.lang) {
          queueEndSession({ commit: true, reason: 'language-switch' });
          return;
        }
        if (session.doc !== doc) rebindSessionDocument(doc);
        const current = resolveSessionImage(session);
        if (!current || !current.isConnected || current.ownerDocument !== doc) {
          // Keep unsaved text on screen; otherwise there is nothing left to edit.
          if (!altWasModified()) queueEndSession({ commit: false, reason: 'image-gone' });
          return;
        }
      }

      if (session && refocusAfterTokenMenu && !isTokenMenuOpen()) {
        refocusAfterTokenMenu = false;
        focusInlineAltInput();
      }

      // Same listener every time, so repeat calls are no-ops unless the preview reloaded.
      doc.addEventListener('mousedown', onPreviewImagePointer, true);

      const img = resolveSelectedEditableImage(doc);

      if (session) {
        if (img) {
          const nextId = imgIdentity(img);
          if (nextId !== session.identity) {
            startSession(img);
          } else {
            requestPositionUpdate();
          }
        }
        return;
      }

      if (img) {
        const identity = imgIdentity(img);
        if (identity === dismissedIdentity) return;
        dismissedIdentity = null;
        startSession(img);
      }
    } finally {
      pollRunning = false;
    }
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(pollSelection, pollIntervalMs);
    pollSelection();
  }

  function boot() {
    ensureUi();
    document.addEventListener('mousedown', onDocumentPointerDown, true);
    document.addEventListener('paste', handleParentPaste, true);
    document.addEventListener('keydown', handleParentKeyDownForPaste, true);

    if (typeof window.gemDomWatchSubscribe === 'function') {
      window.gemDomWatchSubscribe(() => {
        startPolling();
      });
    }
    startPolling();
  }

  window.gemInlineImageAltSessionActive = function gemInlineImageAltSessionActive() {
    return !!session;
  };

  // Right after an image click, focus is still in the preview but typing already goes to
  // the ALT field. Lets token shortcuts target it too. Returns true if the field got focus.
  window.gemFocusInlineImageAlt = function gemFocusInlineImageAlt() {
    if (!session || isOurInputFocused() || !isPreviewFocusContext()) return false;
    focusInlineAltInput();
    return isOurInputFocused();
  };

  // For Save: resolves once pending ALT text is in the editor, or null if there is none.
  window.gemCommitInlineImageAlt = function gemCommitInlineImageAlt() {
    if (!altWasModified()) return null;
    return queueEndSession({ commit: true, reason: 'save' });
  };

  window.gemInlineImageAltShouldBlockShortcut = function gemInlineImageAltShouldBlockShortcut(event) {
    if (!session) return false;
    if (!event) return false;
    const isSave =
      (event.metaKey || event.ctrlKey) && String(event.key || '').toLowerCase() === 's';
    if (isSave) return false;
    const isPaste =
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      (event.key === 'v' || event.key === 'V');
    if (isPaste) return false;
    if (isOurInputFocused()) {
      return !(event.metaKey || event.ctrlKey);
    }
    if (isPreviewFocusContext()) return true;
    return false;
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();