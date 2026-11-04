// link-editor-codemirror-wrap.js
// MAIN world: enable line wrapping on CodeMirror fields that Emarsys keeps single-line
// (link editor URL, ESL snippet dialog in e-float-container, etc.).
(function enableLinkEditorCodeMirrorWrapping() {
  'use strict';

  if (window !== window.top) return;
  if (window.__gemLinkEditorCmWrapInstalled) return;
  window.__gemLinkEditorCmWrapInstalled = true;

  const MIN_EDITOR_HEIGHT_PX = 72;
  const ESL_MIN_EDITOR_HEIGHT_PX = 120;

  function resolveCodeMirror(vceCm) {
    if (!vceCm) return null;
    const cmEl = vceCm.querySelector('.CodeMirror');
    if (cmEl && cmEl.CodeMirror && typeof cmEl.CodeMirror.setOption === 'function') {
      return cmEl.CodeMirror;
    }
    return null;
  }

  function isEslSnippetDialogEditor(vceCm) {
    if (!vceCm || !vceCm.closest) return false;
    const field = vceCm.closest('.e-field');
    if (field && field.querySelector('#cbp-esl-token-dialog-input-code')) return true;
    const dialog = vceCm.closest('e-float-container, .e-dialog__container');
    if (!dialog) return false;
    const title = dialog.querySelector('.e-dialog__title');
    return !!(title && /scripting language snippet/i.test(title.textContent || ''));
  }

  function minHeightFor(vceCm) {
    return isEslSnippetDialogEditor(vceCm) ? ESL_MIN_EDITOR_HEIGHT_PX : MIN_EDITOR_HEIGHT_PX;
  }

  function stopSubtreeWatch(vceCm) {
    const obs = vceCm && vceCm._gemLinkEditorWrapWatch;
    if (obs && typeof obs.disconnect === 'function') {
      obs.disconnect();
    }
    if (vceCm) vceCm._gemLinkEditorWrapWatch = null;
  }

  function applyWrapping(cm, vceCm) {
    if (!cm || typeof cm.setOption !== 'function') return;

    const minH = minHeightFor(vceCm);
    const alreadyWrapped = cm.getOption && cm.getOption('lineWrapping') === true;

    if (!alreadyWrapped) {
      cm.setOption('lineWrapping', true);
      if (typeof cm.setSize === 'function') {
        cm.setSize(null, 'auto');
      }
    }

    if (vceCm && !vceCm.dataset.gemCmMultiline) {
      vceCm.dataset.gemCmMultiline = '1';
      const cmEl = vceCm.querySelector('.CodeMirror');
      if (cmEl) {
        cmEl.style.height = 'auto';
        cmEl.style.minHeight = minH + 'px';
      }
    }

    if (!cm._gemLinkEditorWrapBound) {
      cm._gemLinkEditorWrapBound = true;
      cm.on('changes', function () {
        if (cm.getOption && cm.getOption('lineWrapping') !== true) {
          cm.setOption('lineWrapping', true);
          if (typeof cm.setSize === 'function') cm.setSize(null, 'auto');
        }
      });
    }

    if (!alreadyWrapped && typeof cm.refresh === 'function') {
      requestAnimationFrame(function () {
        cm.refresh();
      });
    }
  }

  function bindResizeRefresh(vceCm) {
    if (!vceCm || vceCm._gemLinkEditorWrapResize) return;
    if (typeof ResizeObserver !== 'function') return;
    let lastWidth = -1;
    const observer = new ResizeObserver(function (entries) {
      const width = entries[0] && entries[0].contentRect ? entries[0].contentRect.width : 0;
      if (Math.abs(width - lastWidth) < 0.5) return;
      lastWidth = width;
      const cm = resolveCodeMirror(vceCm);
      if (cm && typeof cm.refresh === 'function') cm.refresh();
    });
    observer.observe(vceCm);
    vceCm._gemLinkEditorWrapResize = observer;
  }

  function ensureWrapping(vceCm, attemptsLeft) {
    if (!vceCm || !vceCm.isConnected) return;
    bindResizeRefresh(vceCm);

    const cm = resolveCodeMirror(vceCm);
    if (cm) {
      applyWrapping(cm, vceCm);
      stopSubtreeWatch(vceCm);
      return;
    }

    const left = attemptsLeft == null ? 40 : attemptsLeft;
    if (left <= 0) return;
    setTimeout(function () {
      ensureWrapping(vceCm, left - 1);
    }, 100);
  }

  function watchEditor(vceCm) {
    if (!vceCm) return;

    const cm = resolveCodeMirror(vceCm);
    if (cm) {
      ensureWrapping(vceCm);
      return;
    }

    if (!vceCm._gemLinkEditorWrapWatch) {
      const observer = new MutationObserver(function () {
        if (resolveCodeMirror(vceCm)) {
          ensureWrapping(vceCm);
        }
      });
      observer.observe(vceCm, { childList: true, subtree: true });
      vceCm._gemLinkEditorWrapWatch = observer;
    }
    ensureWrapping(vceCm);
  }

  function shouldWrapEditor(vceCm) {
    if (!vceCm || !vceCm.closest) return false;
    if (vceCm.closest('cb-personalizable-input-with-context.link-editor-url')) return true;
    if (isEslSnippetDialogEditor(vceCm)) return true;
    return false;
  }

  function collectEditors(root) {
    const editors = [];
    const seen = new Set();

    function add(el) {
      if (!el || seen.has(el) || !shouldWrapEditor(el)) return;
      seen.add(el);
      editors.push(el);
    }

    const searchRoot = root && root.nodeType === 1 ? root : document;

    searchRoot.querySelectorAll?.('cb-personalizable-input-with-context.link-editor-url vce-codemirror').forEach(add);

    searchRoot.querySelectorAll?.('e-float-container vce-codemirror').forEach((el) => {
      if (shouldWrapEditor(el)) add(el);
    });

    if (root && root.nodeType === 1) {
      if (root.matches?.('vce-codemirror') && shouldWrapEditor(root)) add(root);
      if (root.matches?.('cb-personalizable-input-with-context.link-editor-url')) {
        root.querySelectorAll('vce-codemirror').forEach(add);
      }
      if (root.matches?.('e-float-container') || root.closest?.('e-float-container')) {
        const float = root.matches('e-float-container') ? root : root.closest('e-float-container');
        float?.querySelectorAll('vce-codemirror').forEach((el) => {
          if (shouldWrapEditor(el)) add(el);
        });
      }
    }

    return editors;
  }

  function scan(root) {
    collectEditors(root).forEach(watchEditor);
  }

  function start() {
    scan(document);
    const observeRoot = document.documentElement || document.body;
    if (!observeRoot) return;
    new MutationObserver(function (mutations) {
      mutations.forEach(function (mutation) {
        mutation.addedNodes.forEach(function (node) {
          if (node.nodeType !== 1) return;
          scan(node);
        });
      });
    }).observe(observeRoot, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
