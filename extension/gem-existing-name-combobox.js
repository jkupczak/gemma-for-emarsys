// gem-existing-name-combobox.js — searchable pick list + free-text input (Gemma Snippets category pattern).
(function initGemExistingNameCombobox() {
  'use strict';

  if (window.__gemExistingNameComboboxInstalled) return;
  window.__gemExistingNameComboboxInstalled = true;

  const WRAP_CLASS = 'gem-existing-name-combobox';
  const PANEL_CLASS = 'gem-existing-name-combobox-panel';
  const PANEL_FLOATING_CLASS = 'gem-existing-name-combobox-panel--floating';
  const PANEL_OPEN_CLASS = 'gem-existing-name-combobox-panel--open';
  const SEARCH_CLASS = 'gem-existing-name-combobox-search';
  const LIST_CLASS = 'gem-existing-name-combobox-list';
  const INPUT_CLASS = 'gem-existing-name-combobox-input';
  const OPTION_CLASS = 'gem-existing-name-combobox-option';

  function getPanel(wrap) {
    if (!wrap) return null;
    return wrap._gemExistingNamePanelEl || wrap.querySelector(`.${PANEL_CLASS}`);
  }

  function panelContainsTarget(wrap, target) {
    const panel = getPanel(wrap);
    return !!(panel && target && panel.contains(target));
  }

  function detachFloatingPositionListeners(wrap) {
    if (!wrap || !wrap._gemExistingNameFloatingListeners) return;
    const { onScroll, onResize } = wrap._gemExistingNameFloatingListeners;
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onResize);
    wrap._gemExistingNameFloatingListeners = null;
  }

  function attachPanelToWrap(wrap) {
    const panel = getPanel(wrap);
    if (!panel || !wrap) return;
    panel.classList.remove(PANEL_OPEN_CLASS, PANEL_FLOATING_CLASS);
    panel.style.position = '';
    panel.style.top = '';
    panel.style.left = '';
    panel.style.width = '';
    panel.style.maxHeight = '';
    panel.style.zIndex = '';
    if (panel.parentElement !== wrap) {
      wrap.appendChild(panel);
    }
    const list = panel.querySelector(`.${LIST_CLASS}`);
    if (list) list.style.maxHeight = '';
  }

  function positionFloatingPanel(wrap) {
    if (!wrap || !wrap._gemUseFloatingPanel) return;
    const panel = getPanel(wrap);
    const input = wrap.querySelector(`.${INPUT_CLASS}`);
    if (!panel || !input) return;

    if (panel.parentElement !== document.body) {
      document.body.appendChild(panel);
    }
    panel.classList.add(PANEL_FLOATING_CLASS);

    const rect = input.getBoundingClientRect();
    const gap = 4;
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const listMax = 220;
    const searchBlock = 52;
    const preferredMax = listMax + searchBlock;
    const spaceBelow = viewportH - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    let openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
    let maxHeight = openUp
      ? Math.min(preferredMax, spaceAbove)
      : Math.min(preferredMax, spaceBelow);
    maxHeight = Math.max(120, maxHeight);

    let top = openUp ? rect.top - gap - maxHeight : rect.bottom + gap;
    top = Math.max(8, Math.min(top, viewportH - maxHeight - 8));

    const width = Math.min(rect.width, viewportW - 16);
    let left = rect.left;
    left = Math.max(8, Math.min(left, viewportW - width - 8));

    panel.style.position = 'fixed';
    panel.style.top = `${top}px`;
    panel.style.left = `${left}px`;
    panel.style.width = `${width}px`;
    panel.style.maxHeight = `${maxHeight}px`;
    panel.style.zIndex = '100000';

    const list = panel.querySelector(`.${LIST_CLASS}`);
    if (list) {
      list.style.maxHeight = `${Math.max(80, maxHeight - searchBlock)}px`;
    }
  }

  function bindFloatingPositionListeners(wrap) {
    if (!wrap || !wrap._gemUseFloatingPanel || wrap._gemExistingNameFloatingListeners) return;
    const onScroll = () => {
      if (wrap.classList.contains('is-open')) positionFloatingPanel(wrap);
    };
    const onResize = () => {
      if (wrap.classList.contains('is-open')) positionFloatingPanel(wrap);
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    wrap._gemExistingNameFloatingListeners = { onScroll, onResize };
  }

  function normalizeQuery(value) {
    return String(value || '')
      .trim()
      .toLowerCase();
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function highlightMatchHtml(name, query) {
    const raw = String(name || '');
    const q = normalizeQuery(query);
    if (!q) return escapeHtml(raw);
    const lower = raw.toLowerCase();
    const idx = lower.indexOf(q);
    if (idx < 0) return escapeHtml(raw);
    const before = raw.slice(0, idx);
    const match = raw.slice(idx, idx + q.length);
    const after = raw.slice(idx + q.length);
    return `${escapeHtml(before)}<span class="gem-existing-name-combobox-match">${escapeHtml(match)}</span>${escapeHtml(after)}`;
  }

  function uniqueSortedNames(names) {
    const seen = new Set();
    const out = [];
    (Array.isArray(names) ? names : []).forEach((name) => {
      const n = String(name || '').trim();
      if (!n) return;
      const key = n.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(n);
    });
    out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return out;
  }

  function getNames(wrap) {
    return Array.isArray(wrap && wrap._gemExistingNameOptions) ? wrap._gemExistingNameOptions : [];
  }

  function setNames(wrap, names) {
    if (!wrap) return;
    wrap._gemExistingNameOptions = uniqueSortedNames(names);
  }

  function closeDropdown(wrap) {
    if (!wrap) return;
    wrap.classList.remove('is-open');
    const panel = getPanel(wrap);
    if (panel) panel.classList.remove(PANEL_OPEN_CLASS);
    detachFloatingPositionListeners(wrap);
    if (wrap._gemUseFloatingPanel) attachPanelToWrap(wrap);
    const input = wrap.querySelector(`.${INPUT_CLASS}`);
    if (input) input.setAttribute('aria-expanded', 'false');
  }

  function openDropdown(wrap) {
    if (!wrap) return;
    wrap.classList.add('is-open');
    const input = wrap.querySelector(`.${INPUT_CLASS}`);
    if (input) input.setAttribute('aria-expanded', 'true');
    renderOptions(wrap, input ? input.value : '');
    if (wrap._gemUseFloatingPanel) {
      positionFloatingPanel(wrap);
      bindFloatingPositionListeners(wrap);
      const panel = getPanel(wrap);
      if (panel) panel.classList.add(PANEL_OPEN_CLASS);
    }
  }

  function renderOptions(wrap, query) {
    const list = wrap.querySelector(`.${LIST_CLASS}`);
    if (!list) return;

    const names = getNames(wrap);
    const q = normalizeQuery(query);
    let matches = names;
    if (q) {
      matches = names.filter((name) => normalizeQuery(name).includes(q));
    }

    list.innerHTML = '';
    matches.forEach((name) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = OPTION_CLASS;
      btn.setAttribute('role', 'option');
      btn.dataset.value = name;
      btn.innerHTML = highlightMatchHtml(name, q);
      list.appendChild(btn);
    });

    if (!list.childElementCount) {
      const empty = document.createElement('div');
      empty.className = 'gem-existing-name-combobox-empty';
      empty.textContent = q ? 'No matching names' : 'No saved names yet';
      list.appendChild(empty);
    }
  }

  function mountGemExistingNameCombobox(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const mount = opts.mount;
    if (!mount || mount.nodeType !== Node.ELEMENT_NODE) return null;

    const names = uniqueSortedNames(opts.names);
    const initial = String(opts.value != null ? opts.value : '').trim();

    const wrap = document.createElement('div');
    wrap.className = WRAP_CLASS;
    setNames(wrap, names);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = `e-input ${INPUT_CLASS}`;
    input.value = initial;
    if (opts.placeholder) input.placeholder = String(opts.placeholder);
    if (opts.inputId) input.id = String(opts.inputId);
    if (opts.ariaLabel) input.setAttribute('aria-label', String(opts.ariaLabel));
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-haspopup', 'listbox');
    input.setAttribute('aria-expanded', 'false');

    const panel = document.createElement('div');
    panel.className = PANEL_CLASS;

    const searchWrap = document.createElement('div');
    searchWrap.className = 'gem-existing-name-combobox-search-wrap';

    const searchIcon = document.createElement('span');
    searchIcon.className = 'gem-existing-name-combobox-search-icon';
    searchIcon.setAttribute('aria-hidden', 'true');

    const search = document.createElement('input');
    search.type = 'search';
    search.className = `e-input ${SEARCH_CLASS}`;
    search.setAttribute('aria-label', 'Filter names');
    search.placeholder = 'Search…';
    search.autocomplete = 'off';

    searchWrap.appendChild(searchIcon);
    searchWrap.appendChild(search);

    const list = document.createElement('div');
    list.className = LIST_CLASS;
    list.setAttribute('role', 'listbox');

    panel.appendChild(searchWrap);
    panel.appendChild(list);
    wrap.appendChild(input);
    wrap.appendChild(panel);
    wrap._gemExistingNamePanelEl = panel;
    wrap._gemUseFloatingPanel =
      opts.floatingPanel === true ||
      (opts.floatingPanel !== false && !!(mount.closest && mount.closest('.gem-image-modal')));

    if (opts.extraInputClass) {
      String(opts.extraInputClass)
        .split(/\s+/)
        .filter(Boolean)
        .forEach((cls) => input.classList.add(cls));
    }

    function applyValue(value) {
      input.value = String(value || '');
      closeDropdown(wrap);
      input.focus();
    }

    input.addEventListener('focus', () => {
      openDropdown(wrap);
    });

    input.addEventListener('input', () => {
      openDropdown(wrap);
      renderOptions(wrap, input.value);
    });

    input.addEventListener('keydown', (event) => {
      const options = [...list.querySelectorAll(`.${OPTION_CLASS}`)];
      let index = options.findIndex((el) => el.classList.contains('is-active'));
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDropdown(wrap);
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!options.length) return;
        index = index < options.length - 1 ? index + 1 : 0;
        options.forEach((el, i) => el.classList.toggle('is-active', i === index));
        options[index].scrollIntoView({ block: 'nearest' });
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (!options.length) return;
        index = index > 0 ? index - 1 : options.length - 1;
        options.forEach((el, i) => el.classList.toggle('is-active', i === index));
        options[index].scrollIntoView({ block: 'nearest' });
        return;
      }
      if (event.key === 'Enter' && wrap.classList.contains('is-open')) {
        const active = list.querySelector(`.${OPTION_CLASS}.is-active`) || list.querySelector(`.${OPTION_CLASS}`);
        if (active) {
          event.preventDefault();
          applyValue(active.dataset.value || '');
        }
      }
    });

    search.addEventListener('input', () => {
      renderOptions(wrap, search.value);
    });

    search.addEventListener('keydown', (event) => {
      const options = [...list.querySelectorAll(`.${OPTION_CLASS}`)];
      let index = options.findIndex((el) => el.classList.contains('is-active'));
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDropdown(wrap);
        input.focus();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (!options.length) return;
        index = index < options.length - 1 ? index + 1 : 0;
        options.forEach((el, i) => el.classList.toggle('is-active', i === index));
        options[index].scrollIntoView({ block: 'nearest' });
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (!options.length) return;
        index = index > 0 ? index - 1 : options.length - 1;
        options.forEach((el, i) => el.classList.toggle('is-active', i === index));
        options[index].scrollIntoView({ block: 'nearest' });
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const active = list.querySelector(`.${OPTION_CLASS}.is-active`) || list.querySelector(`.${OPTION_CLASS}`);
        if (active) applyValue(active.dataset.value || '');
      }
    });

    list.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });

    list.addEventListener('click', (event) => {
      const opt = event.target.closest && event.target.closest(`.${OPTION_CLASS}`);
      if (!opt) return;
      applyValue(opt.dataset.value || '');
    });

    document.addEventListener('mousedown', (event) => {
      if (!wrap.isConnected) return;
      if (wrap.contains(event.target)) return;
      if (panelContainsTarget(wrap, event.target)) return;
      closeDropdown(wrap);
    });

    mount.innerHTML = '';
    mount.appendChild(wrap);

    wrap._gemExistingNameGetValue = () => String(input.value || '').trim();
    wrap._gemExistingNameSetValue = (value) => {
      input.value = String(value || '');
    };
    wrap._gemExistingNameUpdateNames = (nextNames) => {
      setNames(wrap, nextNames);
      if (wrap.classList.contains('is-open')) renderOptions(wrap, input.value);
    };

    return wrap;
  }

  window.gemMountExistingNameCombobox = mountGemExistingNameCombobox;

  window.gemExistingNameComboboxGetValue = function gemExistingNameComboboxGetValue(wrap) {
    if (!wrap) return '';
    if (typeof wrap._gemExistingNameGetValue === 'function') return wrap._gemExistingNameGetValue();
    const input = wrap.querySelector(`.${INPUT_CLASS}`);
    return input ? String(input.value || '').trim() : '';
  };

  window.gemExistingNameComboboxSetValue = function gemExistingNameComboboxSetValue(wrap, value) {
    if (!wrap) return;
    if (typeof wrap._gemExistingNameSetValue === 'function') {
      wrap._gemExistingNameSetValue(value);
      return;
    }
    const input = wrap.querySelector(`.${INPUT_CLASS}`);
    if (input) input.value = String(value || '');
  };

  window.gemExistingNameComboboxUpdateNames = function gemExistingNameComboboxUpdateNames(wrap, names) {
    if (!wrap) return;
    if (typeof wrap._gemExistingNameUpdateNames === 'function') {
      wrap._gemExistingNameUpdateNames(names);
      return;
    }
    setNames(wrap, names);
  };
})();
