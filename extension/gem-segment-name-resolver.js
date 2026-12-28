// gem-segment-name-resolver.js — resolve Emarsys combined segment IDs to display names
(function () {
  'use strict';

  const SEGMENT_REGISTRY_KEY_PREFIX = 'registry_segment';
  const COMBINED_SEGMENT_SELECT_ID = 'universal_combined_registry_id';
  const RECIPIENT_SEGMENTS_STORAGE_KEY = 'gemRecipientSegmentNames';
  const PERSIST_DEBOUNCE_MS = 500;

  /** @type {Map<string, string>} */
  let segmentNameById = new Map();
  let lastRegistryScanMs = 0;
  const REGISTRY_SCAN_MIN_INTERVAL_MS = 1500;
  let persistSegmentNamesTimer = null;
  let recipientSegmentsPersistPending = false;

  function normalizeId(raw) {
    const id = String(raw ?? '').trim();
    if (!id || id === '0') return '';
    return id;
  }

  function getRecipientSegmentsStorageScope() {
    try {
      const host = String(window.location.hostname || '').trim().toLowerCase();
      return host || 'default';
    } catch (_) {
      return 'default';
    }
  }

  function getExtensionStorageArea() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        return chrome.storage.local;
      }
    } catch (_) {}
    return null;
  }

  function schedulePersistRecipientSegmentNames() {
    const area = getExtensionStorageArea();
    if (!area) return;
    recipientSegmentsPersistPending = true;
    if (persistSegmentNamesTimer) return;
    persistSegmentNamesTimer = setTimeout(() => {
      persistSegmentNamesTimer = null;
      if (!recipientSegmentsPersistPending) return;
      recipientSegmentsPersistPending = false;

      const scope = getRecipientSegmentsStorageScope();
      const scopedMap = {};
      segmentNameById.forEach((label, id) => {
        scopedMap[id] = label;
      });

      area.get({ [RECIPIENT_SEGMENTS_STORAGE_KEY]: {} }, (result) => {
        const root = result && result[RECIPIENT_SEGMENTS_STORAGE_KEY];
        const store = root && typeof root === 'object' && !Array.isArray(root) ? Object.assign({}, root) : {};
        store[scope] = scopedMap;
        area.set({ [RECIPIENT_SEGMENTS_STORAGE_KEY]: store });
      });
    }, PERSIST_DEBOUNCE_MS);
  }

  function hydrateRecipientSegmentNamesFromStorage() {
    const area = getExtensionStorageArea();
    if (!area) return;
    area.get({ [RECIPIENT_SEGMENTS_STORAGE_KEY]: {} }, (result) => {
      const scope = getRecipientSegmentsStorageScope();
      const root = result && result[RECIPIENT_SEGMENTS_STORAGE_KEY];
      const map = root && root[scope] && typeof root[scope] === 'object' ? root[scope] : {};
      const ids = Object.keys(map);
      if (!ids.length) return;
      ids.forEach((id) => rememberSegmentName(id, map[id]));
      notifySegmentNamesUpdated();
    });
  }

  function rememberSegmentName(id, name) {
    const key = normalizeId(id);
    const label = String(name ?? '').trim();
    if (!key || !label || label.startsWith('--')) return;
    segmentNameById.set(key, label);
  }

  function ingestRegistryEntry(id, name) {
    rememberSegmentName(id, name);
  }

  function walkRegistryNode(node) {
    if (node == null) return;
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return;

    if (Array.isArray(node)) {
      node.forEach(walkRegistryNode);
      return;
    }

    if (typeof node !== 'object') return;

    const id =
      node.id ??
      node.segment_id ??
      node.segmentId ??
      node.value ??
      node._id ??
      node.registry_id;
    const name =
      node.name ??
      node.label ??
      node.title ??
      node.text ??
      node.segment_name ??
      node.segmentName;

    if (id != null && name != null) {
      ingestRegistryEntry(id, name);
    }

    Object.keys(node).forEach((key) => {
      const value = node[key];
      if (value && typeof value === 'object') {
        walkRegistryNode(value);
      } else if (typeof value === 'string' && /^\d+$/.test(String(key))) {
        ingestRegistryEntry(key, value);
      }
    });
  }

  function scanSegmentRegistriesFromLocalStorage() {
    const now = Date.now();
    if (now - lastRegistryScanMs < REGISTRY_SCAN_MIN_INTERVAL_MS) return;
    lastRegistryScanMs = now;

    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key || key.indexOf(SEGMENT_REGISTRY_KEY_PREFIX) !== 0) continue;
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        try {
          walkRegistryNode(JSON.parse(raw));
        } catch (_) {}
      }
    } catch (_) {}
  }

  function ingestSelectOptions(select) {
    if (!select || !select.options) return;
    Array.from(select.options).forEach((opt) => {
      const id = normalizeId(opt.value);
      const text = String(opt.textContent || '').trim();
      if (id && text && !text.startsWith('--')) rememberSegmentName(id, text);
    });
  }

  function ingestSelect2ChosenText(selectId, segmentId) {
    const id = normalizeId(segmentId);
    if (!id) return;
    try {
      const chosen = document.querySelector(`#s2id_${selectId} .select2-chosen`);
      const text = chosen ? String(chosen.textContent || '').trim() : '';
      if (text && !text.startsWith('--')) rememberSegmentName(id, text);
    } catch (_) {}
  }

  function notifySegmentNamesUpdated() {
    if (typeof window.gemRefreshBlockTargetingFromLiveStore === 'function') {
      window.gemRefreshBlockTargetingFromLiveStore();
    }
  }

  function ingestEselectNewSegmentPairs(root) {
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll('input[type="hidden"]').forEach((input) => {
      const id = normalizeId(input.value);
      if (!id || !/^\d+$/.test(id)) return;
      const host =
        input.closest('.e-selectnew')
        || input.closest('cb-async-segment-select, cb-async-recipient-select');
      if (!host) return;
      const valueEl = host.querySelector('.e-selectnew__value');
      if (!valueEl) return;
      rememberSegmentName(id, valueEl.textContent);
    });
  }

  function ingestSegmentsFromApi(segments) {
    if (!Array.isArray(segments) || !segments.length) return false;
    let changed = false;
    segments.forEach((seg) => {
      if (!seg || typeof seg !== 'object') return;
      const id = normalizeId(seg.id ?? seg.segment_id ?? seg.segmentId);
      const label = String(seg.name ?? seg.label ?? seg.title ?? '').trim();
      if (!id || !label || label.startsWith('--')) return;
      if (segmentNameById.get(id) !== label) {
        rememberSegmentName(id, label);
        changed = true;
      }
    });
    if (changed) schedulePersistRecipientSegmentNames();
    return changed;
  }

  function ingestFromBlockTargetingDialog(dialog) {
    if (!dialog || !dialog.querySelectorAll) return;
    const sizeBefore = segmentNameById.size;
    ingestEselectNewSegmentPairs(dialog);
    dialog.querySelectorAll('select').forEach(ingestSelectOptions);
    dialog.querySelectorAll('option').forEach((opt) => {
      rememberSegmentName(opt.value, opt.textContent);
    });
    dialog.querySelectorAll('[role="option"]').forEach((opt) => {
      const id = opt.getAttribute('data-value') || opt.getAttribute('value') || opt.id;
      rememberSegmentName(id, opt.textContent);
    });
    if (segmentNameById.size !== sizeBefore) schedulePersistRecipientSegmentNames();
  }

  function resolveFromDomSelects(id) {
    const key = normalizeId(id);
    if (!key) return '';

    const selects = [
      document.getElementById(COMBINED_SEGMENT_SELECT_ID),
      ...Array.from(document.querySelectorAll('select[id*="segment"], select[name*="segment"]')),
    ].filter(Boolean);

    for (let i = 0; i < selects.length; i += 1) {
      const select = selects[i];
      ingestSelectOptions(select);
      const matched = Array.from(select.options).find((opt) => normalizeId(opt.value) === key);
      if (matched) {
        const text = String(matched.textContent || '').trim();
        if (text && !text.startsWith('--')) return text;
      }
      if (select.id) ingestSelect2ChosenText(select.id, key);
    }

    return segmentNameById.get(key) || '';
  }

  function refreshSegmentNameCache() {
    scanSegmentRegistriesFromLocalStorage();
    ingestSelectOptions(document.getElementById(COMBINED_SEGMENT_SELECT_ID));
    ingestEselectNewSegmentPairs(document);
  }

  function resolveSegmentDisplayName(id) {
    const key = normalizeId(id);
    if (!key) return '';
    refreshSegmentNameCache();
    const cached = segmentNameById.get(key);
    if (cached) return cached;
    const fromDom = resolveFromDomSelects(key);
    return fromDom || '';
  }

  window.gemRememberSegmentName = rememberSegmentName;
  window.gemRefreshSegmentNameCache = refreshSegmentNameCache;
  window.gemIngestSegmentNamesFromBlockTargetingDialog = ingestFromBlockTargetingDialog;
  window.gemIngestSegmentsFromApi = function gemIngestSegmentsFromApi(segments) {
    const changed = ingestSegmentsFromApi(segments);
    if (changed) notifySegmentNamesUpdated();
    return changed;
  };
  window.gemResolveSegmentDisplayName = resolveSegmentDisplayName;

  refreshSegmentNameCache();
  hydrateRecipientSegmentNamesFromStorage();

  window.addEventListener('message', (event) => {
    const data = event && event.data;
    if (!data || data.type !== 'gem-recipients-segments-loaded') return;
    if (typeof window.gemIngestSegmentsFromApi === 'function') {
      window.gemIngestSegmentsFromApi(data.segments);
    }
  });

  window.addEventListener('storage', (event) => {
    const key = String(event.key || '');
    if (key.indexOf(SEGMENT_REGISTRY_KEY_PREFIX) === 0) {
      lastRegistryScanMs = 0;
      refreshSegmentNameCache();
      if (typeof window.gemRefreshBlockTargetingFromLiveStore === 'function') {
        window.gemRefreshBlockTargetingFromLiveStore();
      }
    }
  });
})();