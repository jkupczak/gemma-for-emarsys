// gem-check.js — Gemma Check fullscreen campaign comparison table
console.log('[Gem] gem-check.js loaded');

(function () {
  'use strict';

  const MODAL_ID = 'gem-gemma-check';
  const CAMPAIGN_ROUTE = 'contentBlocks/campaign';
  const SKELETON_REQUEST = 'gem-draft-skeleton-request';
  const SKELETON_RESPONSE = 'gem-draft-skeleton-response';
  const LIVE_SKELETON_TIMEOUT_MS = 5000;
  const CHECK_NAV_ID = 'gem-nav-check-item';
  const GEMMA_CHECK_TITLE_ICON_SVG_FALLBACK =
    '<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="currentColor" aria-hidden="true"><path d="m424-296 282-282-56-56-226 226-114-114-56 56 170 170Zm56 216q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z"/></svg>';
  const ROWS_STORAGE_KEY = 'gemGemmaCheckHiddenRows';
  const CUSTOM_ROWS_STORAGE_KEY = 'gemGemmaCheckCustomBlockRows';
  const PREFLIGHT_LANGUAGE_ALERTS_KEY = 'gemPreflightLanguageAlertsByCampaignV1';
  const CAMPAIGN_SORT_STORAGE_KEY = 'gemGemmaCheckCampaignSort';
  const TOKEN_DISPLAY_STORAGE_KEY = 'gemGemmaCheckTokenDisplay';
  const PERS_TOKEN_BLOCK_RE = /\{#\s*pers-token:\d+\s+[^#]+?\s*#\}([\s\S]*?)\{#\s*pers-token:\d+\s*#\}/gi;
  const PERS_TOKEN_TAG_RE = /\{#\s*pers-token:\d+(?:\s+[^#]+?)?\s*#\}/gi;
  const GEM_CHECK_TOKEN_MARK_START = '\uE000';
  const GEM_CHECK_TOKEN_MARK_END = '\uE001';
  const GEM_CHECK_INLINE_TOKEN_RE = /\uE000([\s\S]*?)\uE001|(\{\{[\s\S]*?\}\})|(\{%[\s\S]*?%\})/g;
  const E_TOKEN_SPAN_RE = /<span[^>]*\be-token\b[^>]*>([\s\S]*?)<\/span>/gi;
  const CHECK_ROW_SECTION_LABELS = {
    'email-basics': 'Email basics',
    variables: 'Style Settings',
    'block-content': 'Block content',
  };

  let modalEl = null;
  let modalOpen = false;
  let escapeUnsub = null;
  let rowsPickerEl = null;
  let rowsPickerEscapeUnsub = null;
  let backpackModalEl = null;
  /** @type {object[]|null} */
  let lastCheckGroups = null;
  /** @type {Set<string>} */
  let hiddenRowIds = new Set();
  /** @type {{ id: string, label: string, blockTemplate: string, contentPath: string }[]} */
  let customBlockRows = [];
  /** @type {Record<string, Record<string, { count?: number }|number>>|null} */
  let lastPreflightByCampaign = null;
  /** @type {'name'|'tab-order'} */
  let campaignSortMode = 'name';
  /** @type {'label'|'raw'} */
  let tokenDisplayMode = 'label';
  /** @type {Set<string>} Tab ids hidden for this Gemma Check session only. */
  let hiddenCheckTabIds = new Set();
  let campaignHeadMenuEl = null;
  let campaignHeadMenuAnchor = null;
  let campaignHeadMenuDismiss = null;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isDeveloperDebugEnabled() {
    try {
      if (typeof window.gemIsDebugLoggingEnabled === 'function') {
        return !!window.gemIsDebugLoggingEnabled();
      }
      if (typeof window.GEM_DEBUG === 'boolean') return window.GEM_DEBUG;
      return localStorage.getItem('gemDebugLogging') === 'true';
    } catch (_) {
      return false;
    }
  }

  function findCheckGroupByTabId(tabIdStr) {
    const tabId = String(tabIdStr || '').trim();
    if (!tabId || !lastCheckGroups) return null;
    return (
      lastCheckGroups.find((group) => gemCheckRefreshTabId(group) === tabId) || null
    );
  }

  function backpackPayloadForGroup(group) {
    if (!group) return { error: 'Campaign not found in Gemma Check.' };
    if (!group.ok || !group.campaign) {
      return {
        error: group.error || 'Could not read campaign data.',
        tabId: group.tabId,
        campaignName: group.campaignName || group.tabTitle || 'Campaign',
      };
    }
    return group.campaign;
  }

  function formatBackpackJson(value) {
    try {
      return JSON.stringify(value, null, 2);
    } catch (_) {
      return JSON.stringify({ error: 'Could not serialize backpack JSON.' }, null, 2);
    }
  }

  function isCampaignEditorPage() {
    try {
      const url = new URL(window.location.href);
      if (!(url.pathname || '').includes('bootstrap.php')) return false;
      const route = decodeURIComponent(url.searchParams.get('r') || '').trim();
      return route.includes(CAMPAIGN_ROUTE) && url.searchParams.get('gemStripped') !== 'true';
    } catch (_) {
      return false;
    }
  }

  function campaignIdFromPageUrl() {
    try {
      const url = new URL(window.location.href);
      return String(url.searchParams.get('id') || url.searchParams.get('camp_id') || '').trim();
    } catch (_) {
      return '';
    }
  }

  function campaignStorageIdFromCampaign(campaign, urlId) {
    const fromUrl = String(urlId || '').trim();
    if (fromUrl) return fromUrl;
    if (!campaign || typeof campaign !== 'object') return '';
    if (campaign.id != null && String(campaign.id).trim()) return String(campaign.id).trim();
    if (campaign._id != null && String(campaign._id).trim()) return String(campaign._id).trim();
    return '';
  }

  function loadPreflightAlertsByCampaign() {
    return new Promise((resolve) => {
      try {
        if (!chrome || !chrome.storage || !chrome.storage.local) {
          resolve({});
          return;
        }
        chrome.storage.local.get({ [PREFLIGHT_LANGUAGE_ALERTS_KEY]: {} }, (res) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({});
            return;
          }
          const raw = res && res[PREFLIGHT_LANGUAGE_ALERTS_KEY];
          resolve(raw && typeof raw === 'object' ? raw : {});
        });
      } catch (_) {
        resolve({});
      }
    });
  }

  function preflightCountFromStorageEntry(entry) {
    if (entry == null) return 0;
    if (typeof entry === 'number') return Math.max(0, entry);
    if (typeof entry === 'object') {
      return Math.max(0, Number.parseInt(String(entry.count), 10) || 0);
    }
    return 0;
  }

  function resolvePreflightCampaignMap(group) {
    const store = lastPreflightByCampaign;
    if (!store || typeof store !== 'object' || !group) return null;
    const keys = [];
    if (group.campaignStorageId) keys.push(String(group.campaignStorageId).trim());
    const campaign = group.campaign;
    if (campaign && typeof campaign === 'object') {
      if (campaign.id != null) keys.push(String(campaign.id).trim());
      if (campaign._id != null) keys.push(String(campaign._id).trim());
    }
    const seen = new Set();
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (store[key]) return store[key];
    }
    return null;
  }

  function getPreflightIssueCount(group, langKey) {
    const map = resolvePreflightCampaignMap(group);
    if (!map || !langKey) return 0;
    return preflightCountFromStorageEntry(map[langKey]);
  }

  function groupHasPreflightErrors(group) {
    if (!group) return false;
    const keys = Array.isArray(group.languageKeys) ? group.languageKeys : [];
    if (keys.length) {
      return keys.some((langKey) => getPreflightIssueCount(group, langKey) > 0);
    }
    const map = resolvePreflightCampaignMap(group);
    if (!map || typeof map !== 'object') return false;
    return Object.keys(map).some((langKey) => preflightCountFromStorageEntry(map[langKey]) > 0);
  }

  function countVisibleEmailsWithPreflightErrors(groups) {
    return visibleCheckGroups(groups).filter((group) => groupHasPreflightErrors(group)).length;
  }

  function preflightWarningText(emailCount) {
    const count = Math.max(0, Number(emailCount) || 0);
    if (count === 1) return '1 email in this table has preflight errors.';
    if (count > 1) return `${count} emails in this table have preflight errors.`;
    return '';
  }

  function syncPreflightWarningNotice(groups) {
    const notice = modalEl && modalEl.querySelector('.gem-gemma-check__preflight-warning');
    if (!notice) return;
    const count = groups ? countVisibleEmailsWithPreflightErrors(groups) : 0;
    const text = preflightWarningText(count);
    notice.textContent = text;
    notice.hidden = !text;
  }

  function formatBool(value) {
    return value ? 'Yes' : 'No';
  }

  function formatDraft(value) {
    return value ? 'Draft' : 'Published';
  }

  function formatCellText(value) {
    const raw = value == null ? '' : String(value);
    return raw.trim() ? raw : '—';
  }

  function decodePersTokenMetaB64(encoded) {
    const raw = String(encoded || '').trim();
    if (!raw) return null;
    try {
      return JSON.parse(decodeURIComponent(escape(atob(raw))));
    } catch (_) {
      try {
        return JSON.parse(atob(raw));
      } catch (err) {
        return null;
      }
    }
  }

  function persTokenLabelFromBlock(fullBlock, innerCode) {
    const openMatch = String(fullBlock || '').match(/\{#\s*pers-token:\d+\s+([^#]+?)\s*#\}/i);
    const meta = openMatch ? decodePersTokenMetaB64(openMatch[1].trim()) : null;
    if (meta && typeof meta === 'object') {
      if (meta.preview != null && String(meta.preview).trim()) {
        return String(meta.preview).trim();
      }
      if (meta.tokenName != null && String(meta.tokenName).trim()) {
        return String(meta.tokenName).trim();
      }
      if (meta.name != null && String(meta.name).trim()) {
        return String(meta.name).trim();
      }
      if (meta.token && meta.token.name != null && String(meta.token.name).trim()) {
        return String(meta.token.name).trim();
      }
    }
    return String(innerCode || '').trim();
  }

  function formatPersTokensInText(text, mode) {
    let s = String(text ?? '');
    if (!s.includes('pers-token')) return s;
    let prev;
    do {
      prev = s;
      s = s.replace(PERS_TOKEN_BLOCK_RE, (full, inner) => {
        const code = String(inner || '').trim();
        if (mode === 'raw') return code;
        const label = persTokenLabelFromBlock(full, code);
        if (!label) return '';
        return GEM_CHECK_TOKEN_MARK_START + label + GEM_CHECK_TOKEN_MARK_END;
      });
      s = s.replace(PERS_TOKEN_TAG_RE, '');
    } while (s !== prev);
    return s.replace(/\s{2,}/g, ' ');
  }

  function etokenScriptFromSpanHtml(spanHtml) {
    const contentMatch = String(spanHtml || '').match(/token-content=(?:"([^"]*)"|'([^']*)')/i);
    const attr = contentMatch ? contentMatch[1] || contentMatch[2] || '' : '';
    if (!attr) return '';
    try {
      const jsonStr = decodeURIComponent(attr);
      const parsed = JSON.parse(jsonStr);
      if (parsed && parsed.script != null) return String(parsed.script);
    } catch (_) {}
    return '';
  }

  function markEtokenSpansInHtml(html, mode) {
    const displayMode = mode === 'raw' ? 'raw' : 'label';
    return String(html ?? '').replace(E_TOKEN_SPAN_RE, (fullSpan, inner) => {
      let text = '';
      if (displayMode === 'raw') {
        text = (etokenScriptFromSpanHtml(fullSpan) || stripHtml(inner)).replace(/\s+/g, ' ').trim();
      } else {
        text = stripHtml(inner).replace(/\s+/g, ' ').trim();
      }
      if (!text) return '';
      return GEM_CHECK_TOKEN_MARK_START + text + GEM_CHECK_TOKEN_MARK_END;
    });
  }

  function htmlFieldToPlainText(html, mode) {
    const displayMode = mode === 'raw' ? 'raw' : 'label';
    let s = formatPersTokensInText(html, displayMode);
    s = markEtokenSpansInHtml(s, displayMode);
    return stripHtml(s);
  }

  function plainFieldToDisplayText(value, mode) {
    const displayMode = mode === 'raw' ? 'raw' : 'label';
    return formatPersTokensInText(value, displayMode).trim();
  }

  function cellValueUsesTokenMarkup(value) {
    const s = String(value == null ? '' : value);
    return (
      s.includes('pers-token') ||
      s.includes('{{') ||
      s.includes('{%') ||
      /\be-token\b/i.test(s) ||
      s.includes(GEM_CHECK_TOKEN_MARK_START)
    );
  }

  function plainTextToHighlightedHtml(text) {
    const s = String(text ?? '');
    if (!s.trim()) return escapeHtml('—');
    GEM_CHECK_INLINE_TOKEN_RE.lastIndex = 0;
    let html = '';
    let last = 0;
    let match = GEM_CHECK_INLINE_TOKEN_RE.exec(s);
    while (match) {
      if (match.index > last) {
        html += escapeHtml(s.slice(last, match.index));
      }
      const tokenText = match[1] || match[2] || match[3] || '';
      if (tokenText) {
        html += `<span class="gem-gemma-check__inline-token">${escapeHtml(tokenText)}</span>`;
      }
      last = match.index + match[0].length;
      match = GEM_CHECK_INLINE_TOKEN_RE.exec(s);
    }
    if (last < s.length) html += escapeHtml(s.slice(last));
    return html || escapeHtml('—');
  }

  function formatEmailLineDisplayHtml(value, mode) {
    const displayMode = mode != null ? mode : tokenDisplayMode;
    return plainTextToHighlightedHtml(plainFieldToDisplayText(value, displayMode));
  }

  function formatRichTextFieldDisplayHtml(value, mode) {
    const displayMode = mode != null ? mode : tokenDisplayMode;
    const raw = value == null ? '' : String(value);
    if (!raw.trim()) return escapeHtml('—');
    const looksHtml = /<[a-z][^>]*>/i.test(raw);
    const plain = looksHtml
      ? htmlFieldToPlainText(raw, displayMode)
      : plainFieldToDisplayText(raw, displayMode);
    return plainTextToHighlightedHtml(plain);
  }

  function wrapGemmaCheckCellTextHtml(innerHtml) {
    return `<span class="gem-gemma-check__cell-text">${innerHtml}</span>`;
  }

  function wrapGemmaCheckCellMonoHtml(innerHtml) {
    return `<span class="gem-gemma-check__cell-mono">${innerHtml}</span>`;
  }

  function stripHtml(html) {
    const raw = String(html ?? '');
    if (!raw) return '';
    let host = null;
    try {
      host = document.createElement('div');
      host.innerHTML = raw;
      return (host.textContent || host.innerText || '').replace(/\s+/g, ' ').trim();
    } catch (_) {
      return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  function parseBlockContentPath(pathExpr) {
    const s = String(pathExpr || '').trim();
    if (!s) return [];
    /** @type {string[]} */
    const segments = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === '.') {
        i += 1;
        continue;
      }
      if (ch === '[') {
        const quote = s[i + 1];
        if (quote === '"' || quote === "'") {
          const closeQuote = s.indexOf(quote, i + 2);
          if (closeQuote === -1) break;
          segments.push(s.slice(i + 2, closeQuote));
          i = closeQuote + 1;
          if (s[i] === ']') i += 1;
          continue;
        }
      }
      const ident = s.slice(i).match(/^([a-zA-Z_][\w]*)/);
      if (ident) {
        segments.push(ident[1]);
        i += ident[1].length;
        continue;
      }
      break;
    }
    return segments;
  }

  function resolveValueAtPath(root, segments) {
    let cur = root;
    for (let i = 0; i < segments.length; i += 1) {
      if (cur == null || typeof cur !== 'object') return undefined;
      cur = cur[segments[i]];
    }
    return cur;
  }

  function getBlocksForLanguage(campaign, langKey) {
    const content = campaign && campaign.contents && campaign.contents[langKey];
    const blocks = content && content.blocks;
    return Array.isArray(blocks) ? blocks : [];
  }

  function collectBlockFieldValues(campaign, langKey, blockTemplate, contentPath) {
    const template = String(blockTemplate || '').trim();
    const segments = parseBlockContentPath(contentPath);
    if (!template || !segments.length) return [];
    /** @type {unknown[]} */
    const values = [];
    getBlocksForLanguage(campaign, langKey).forEach((block) => {
      if (!block || String(block.template || '').trim() !== template) return;
      const raw = resolveValueAtPath(block, segments);
      if (raw == null) return;
      if (typeof raw === 'string' && !raw.trim()) return;
      values.push(raw);
    });
    return values;
  }

  function formatBlockContentCellHtml(values) {
    if (!values || !values.length) return null;
    const parts = values.map((raw) => {
      if (raw != null && typeof raw === 'object') {
        try {
          const text = formatCellText(JSON.stringify(raw));
          return text === '—' ? '' : escapeHtml(text);
        } catch (_) {
          const text = formatCellText(String(raw));
          return text === '—' ? '' : escapeHtml(text);
        }
      }
      return formatRichTextFieldDisplayHtml(String(raw));
    });
    const joined = parts.filter((p) => p && p !== escapeHtml('—')).join('\n\n');
    return joined || null;
  }

  function customRowDefId(entry) {
    return `custom:${String(entry.id || '').trim()}`;
  }

  function newCustomRowId() {
    return `cr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  const BUILTIN_CUSTOM_BLOCK_ROWS = [
    {
      id: 'cr_builtin_fine_print',
      label: 'Fine print',
      blockTemplate: '65cfdc987179ca9e85000002',
      contentPath: 'content["fine print"].value',
    },
  ];

  function customBlockRowKey(entry) {
    return `${String(entry.blockTemplate || '').trim()}\0${String(entry.contentPath || '').trim()}`;
  }

  function ensureBuiltinCustomBlockRows() {
    let changed = false;
    BUILTIN_CUSTOM_BLOCK_ROWS.forEach((builtin) => {
      const key = customBlockRowKey(builtin);
      if (customBlockRows.some((row) => customBlockRowKey(row) === key)) return;
      customBlockRows.push({
        id: builtin.id,
        label: builtin.label,
        blockTemplate: builtin.blockTemplate,
        contentPath: builtin.contentPath,
      });
      changed = true;
    });
    if (changed) saveCustomBlockRows();
  }

  function normalizeCustomBlockRows(raw) {
    const list = Array.isArray(raw) ? raw : [];
    /** @type {{ id: string, label: string, blockTemplate: string, contentPath: string }[]} */
    const out = [];
    const seen = new Set();
    list.forEach((entry) => {
      if (!entry || typeof entry !== 'object') return;
      const label = String(entry.label || '').trim();
      const blockTemplate = String(
        entry.blockTemplate ||
          entry.block_template ||
          entry.template ||
          entry.blockId ||
          entry.block_id ||
          ''
      ).trim();
      const contentPath = String(entry.contentPath || entry.content_path || '').trim();
      if (!label || !blockTemplate || !contentPath) return;
      let id = String(entry.id || '').trim();
      if (!id || seen.has(id)) id = newCustomRowId();
      seen.add(id);
      out.push({ id, label, blockTemplate, contentPath });
    });
    return out;
  }

  function groupBoundaryClass(groupIndex) {
    return groupIndex > 0 ? 'gem-gemma-check__group-boundary' : '';
  }

  function groupEndBoundaryClass(groupIndex, groupCount) {
    return groupIndex < groupCount - 1 ? 'gem-gemma-check__group-boundary-end' : '';
  }

  function loadHiddenRowIds() {
    return new Promise((resolve) => {
      hiddenRowIds = new Set();
      try {
        if (!chrome || !chrome.storage || !chrome.storage.sync) {
          resolve(hiddenRowIds);
          return;
        }
        chrome.storage.sync.get({ [ROWS_STORAGE_KEY]: [] }, (res) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(hiddenRowIds);
            return;
          }
          const raw = res && res[ROWS_STORAGE_KEY];
          const list = Array.isArray(raw) ? raw : [];
          list.forEach((id) => {
            const key = String(id || '').trim();
            if (key) hiddenRowIds.add(key);
          });
          resolve(hiddenRowIds);
        });
      } catch (_) {
        resolve(hiddenRowIds);
      }
    });
  }

  function saveHiddenRowIds() {
    const payload = Array.from(hiddenRowIds);
    try {
      if (chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.set({ [ROWS_STORAGE_KEY]: payload });
      }
    } catch (_) {}
  }

  function loadCustomBlockRows() {
    return new Promise((resolve) => {
      customBlockRows = [];
      try {
        if (!chrome || !chrome.storage || !chrome.storage.sync) {
          customBlockRows = normalizeCustomBlockRows([]);
          ensureBuiltinCustomBlockRows();
          resolve(customBlockRows);
          return;
        }
        chrome.storage.sync.get({ [CUSTOM_ROWS_STORAGE_KEY]: [] }, (res) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            customBlockRows = normalizeCustomBlockRows([]);
            ensureBuiltinCustomBlockRows();
            resolve(customBlockRows);
            return;
          }
          customBlockRows = normalizeCustomBlockRows(res && res[CUSTOM_ROWS_STORAGE_KEY]);
          ensureBuiltinCustomBlockRows();
          resolve(customBlockRows);
        });
      } catch (_) {
        customBlockRows = normalizeCustomBlockRows([]);
        ensureBuiltinCustomBlockRows();
        resolve(customBlockRows);
      }
    });
  }

  function saveCustomBlockRows() {
    try {
      if (chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.set({ [CUSTOM_ROWS_STORAGE_KEY]: customBlockRows });
      }
    } catch (_) {}
  }

  function isRowVisible(rowId) {
    return !hiddenRowIds.has(rowId);
  }

  function formatUpdatedAt(value) {
    if (value == null || value === '') return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    try {
      return d.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
    } catch (_) {
      return d.toISOString();
    }
  }

  function sortLanguageKeys(keys, masterLocale) {
    const list = (Array.isArray(keys) ? keys : [])
      .map((k) => String(k || '').trim())
      .filter(Boolean);
    const uniq = [];
    const seen = new Set();
    list.forEach((k) => {
      if (seen.has(k)) return;
      seen.add(k);
      uniq.push(k);
    });
    uniq.sort((a, b) => a.localeCompare(b));
    const master = String(masterLocale || '').trim();
    if (master && uniq.includes(master)) {
      return [master, ...uniq.filter((k) => k !== master)];
    }
    return uniq;
  }

  function campaignDisplayName(campaign, suiteProps, tabTitle) {
    if (suiteProps && suiteProps.name) return String(suiteProps.name).trim();
    if (campaign && campaign.name) return String(campaign.name).trim();
    if (tabTitle) return String(tabTitle).trim();
    return 'Campaign';
  }

  function parseCampaignFromSkeletonResult(result) {
    if (!result || !result.ok || !result.body) return { campaign: null, suiteCampaignProperties: null };
    let parsed = null;
    try {
      parsed = JSON.parse(result.body);
    } catch (_) {
      return { campaign: null, suiteCampaignProperties: null };
    }
    const campaign = parsed && parsed.campaign;
    if (!campaign || typeof campaign !== 'object') {
      return { campaign: null, suiteCampaignProperties: null };
    }
    return {
      campaign,
      suiteCampaignProperties: extractSuitePropsFromSnapshot(parsed),
    };
  }

  function getCachedSnapshotByIds(ids) {
    if (typeof window.gemGetCachedContentBlocksSnapshot !== 'function') return null;
    const list = (Array.isArray(ids) ? ids : [ids])
      .map((id) => String(id || '').trim())
      .filter(Boolean);
    const seen = new Set();
    for (let i = 0; i < list.length; i += 1) {
      const id = list[i];
      if (seen.has(id)) continue;
      seen.add(id);
      const snapshot = window.gemGetCachedContentBlocksSnapshot(id);
      if (snapshot) return snapshot;
    }
    return null;
  }

  function extractSuitePropsFromSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return null;
    return snapshot.suiteCampaignProperties || snapshot.suite_campaign_properties || null;
  }

  function extractCampaignFromSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return null;
    if (snapshot.campaign && typeof snapshot.campaign === 'object') return snapshot.campaign;
    if (snapshot.contents && typeof snapshot.contents === 'object') return snapshot;
    return null;
  }

  function requestLiveSkeleton() {
    return new Promise((resolve) => {
      if (!isCampaignEditorPage()) {
        resolve({ ok: false, error: 'not_campaign_editor' });
        return;
      }
      const requestId = 'gem-check-skeleton-' + Date.now() + '-' + Math.random().toString(36).slice(2);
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
        if (!data || data.source !== SKELETON_RESPONSE || data.requestId !== requestId) return;
        finish(data);
      };

      window.addEventListener('message', onMessage);
      const timer = setTimeout(() => {
        finish({ ok: false, error: 'timeout' });
      }, LIVE_SKELETON_TIMEOUT_MS);

      try {
        window.postMessage({ source: SKELETON_REQUEST, requestId }, '*');
      } catch (err) {
        finish({ ok: false, error: err && err.message ? err.message : 'request_failed' });
      }
    });
  }

  async function readCampaignSnapshotForTab() {
    let suiteProps = null;
    let campaign = null;

    const live = await requestLiveSkeleton();
    const liveParsed = parseCampaignFromSkeletonResult(live);
    campaign = liveParsed.campaign;
    suiteProps = liveParsed.suiteCampaignProperties;

    if (!campaign) {
      const cached = getCachedSnapshotByIds([campaignIdFromPageUrl()]);
      if (cached) {
        suiteProps = extractSuitePropsFromSnapshot(cached);
        campaign = extractCampaignFromSnapshot(cached);
      }
    }

    if (campaign && campaign.suite_campaign_id != null && !suiteProps) {
      const cachedBySuite = getCachedSnapshotByIds([String(campaign.suite_campaign_id)]);
      if (cachedBySuite) {
        suiteProps = extractSuitePropsFromSnapshot(cachedBySuite);
      }
    }

    if (!campaign || !campaign.contents || typeof campaign.contents !== 'object') {
      return {
        ok: false,
        error: (live && live.error) || 'no_campaign_data',
        campaignName: document.title || 'Campaign',
      };
    }

    const languageKeys = sortLanguageKeys(Object.keys(campaign.contents), campaign.master_locale);
    return {
      ok: true,
      campaign,
      suiteCampaignProperties: suiteProps,
      campaignName: campaignDisplayName(campaign, suiteProps, document.title),
      languageKeys,
      campaignStorageId: campaignStorageIdFromCampaign(campaign, campaignIdFromPageUrl()),
    };
  }

  function collectOpenCampaignsFromBackground() {
    return new Promise((resolve) => {
      if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve({ ok: false, error: 'no_runtime', groups: [] });
        return;
      }
      chrome.runtime.sendMessage({ action: 'gemCheckCollectOpenCampaigns' }, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message, groups: [] });
          return;
        }
        resolve(res && typeof res === 'object' ? res : { ok: false, groups: [] });
      });
    });
  }

  function gemCheckGroupDisplayName(group) {
    return (
      String((group && (group.campaignName || group.tabTitle)) || 'Campaign')
        .trim() || 'Campaign'
    );
  }

  function normalizeGroupFields(rawGroups) {
    const groups = Array.isArray(rawGroups) ? rawGroups : [];
    return groups.map((g, index) => {
      const campaign = g && g.campaign;
      const master = campaign && campaign.master_locale;
      const languageKeys = sortLanguageKeys(
        g && g.languageKeys && g.languageKeys.length
          ? g.languageKeys
          : campaign && campaign.contents
            ? Object.keys(campaign.contents)
            : [],
        master
      );
      const campaignStorageId =
        (g && g.campaignStorageId && String(g.campaignStorageId).trim()) ||
        campaignStorageIdFromCampaign(campaign, '');
      const tabOrder =
        g && g.tabOrder != null && Number.isFinite(Number(g.tabOrder))
          ? Number(g.tabOrder)
          : index;
      return Object.assign({}, g, { languageKeys, campaignStorageId, tabOrder });
    });
  }

  function applyCampaignSort(groups) {
    const list = (Array.isArray(groups) ? groups : []).slice();
    if (campaignSortMode === 'tab-order') {
      list.sort((a, b) => (Number(a.tabOrder) || 0) - (Number(b.tabOrder) || 0));
      return list;
    }
    list.sort((a, b) =>
      gemCheckGroupDisplayName(a).localeCompare(gemCheckGroupDisplayName(b), undefined, {
        sensitivity: 'base',
      })
    );
    return list;
  }

  function normalizeCampaignSortMode(value) {
    return String(value || 'name').trim() === 'tab-order' ? 'tab-order' : 'name';
  }

  function normalizeTokenDisplayMode(value) {
    return String(value || 'label').trim() === 'raw' ? 'raw' : 'label';
  }

  function loadGemmaCheckViewPrefs() {
    return new Promise((resolve) => {
      campaignSortMode = 'name';
      tokenDisplayMode = 'label';
      try {
        if (!chrome || !chrome.storage || !chrome.storage.sync) {
          resolve();
          return;
        }
        chrome.storage.sync.get(
          {
            [CAMPAIGN_SORT_STORAGE_KEY]: 'name',
            [TOKEN_DISPLAY_STORAGE_KEY]: 'label',
          },
          (res) => {
            if (chrome.runtime && chrome.runtime.lastError) {
              resolve();
              return;
            }
            campaignSortMode = normalizeCampaignSortMode(res && res[CAMPAIGN_SORT_STORAGE_KEY]);
            tokenDisplayMode = normalizeTokenDisplayMode(res && res[TOKEN_DISPLAY_STORAGE_KEY]);
            resolve();
          }
        );
      } catch (_) {
        resolve();
      }
    });
  }

  function saveGemmaCheckViewPref(key, value) {
    try {
      if (chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.set({ [key]: value });
      }
    } catch (_) {}
  }

  function applyGemmaCheckViewPrefsFromStorage(changes, area) {
    if (area !== 'sync' || !changes) return;
    let changed = false;
    if (changes[CAMPAIGN_SORT_STORAGE_KEY]) {
      const next = normalizeCampaignSortMode(changes[CAMPAIGN_SORT_STORAGE_KEY].newValue);
      if (next !== campaignSortMode) {
        campaignSortMode = next;
        changed = true;
      }
    }
    if (changes[TOKEN_DISPLAY_STORAGE_KEY]) {
      const next = normalizeTokenDisplayMode(changes[TOKEN_DISPLAY_STORAGE_KEY].newValue);
      if (next !== tokenDisplayMode) {
        tokenDisplayMode = next;
        changed = true;
      }
    }
    if (!changed || !modalOpen) return;
    updateCampaignSortToggleUi();
    updateTokenDisplayToggleUi();
    if (lastCheckGroups) renderTableFromCache();
  }

  function campaignSortModeLabel(mode) {
    return mode === 'tab-order' ? 'Tab order' : 'A–Z';
  }

  function countVisibleEmails(groups) {
    return visibleCheckGroups(groups).reduce((sum, group) => {
      const keys = Array.isArray(group.languageKeys) ? group.languageKeys : [];
      if (!group.ok || !keys.length) return sum + 1;
      return sum + keys.length;
    }, 0);
  }

  function headerSummaryText(groups) {
    const visible = visibleCheckGroups(groups);
    const emailCount = countVisibleEmails(groups);
    const campaignCount = visible.length;
    const languages = new Set();
    visible.forEach((group) => {
      (Array.isArray(group.languageKeys) ? group.languageKeys : []).forEach((langKey) => {
        const key = String(langKey || '').trim();
        if (key) languages.add(key);
      });
    });
    const languageCount = languages.size;
    const emailLabel = emailCount === 1 ? 'email' : 'emails';
    const campaignLabel = campaignCount === 1 ? 'campaign' : 'campaigns';
    const languageLabel = languageCount === 1 ? 'language' : 'languages';
    return `${emailCount} ${emailLabel} (${campaignCount} ${campaignLabel}, ${languageCount} ${languageLabel})`;
  }

  function syncHeaderSummary(groups) {
    const summary = modalEl && modalEl.querySelector('.gem-gemma-check__summary');
    if (!summary) return;
    if (!groups) {
      summary.hidden = true;
      summary.textContent = '';
      return;
    }
    summary.textContent = headerSummaryText(groups);
    summary.hidden = false;
  }

  function updateCampaignSortToggleUi() {
    const btn = modalEl && modalEl.querySelector('.gem-gemma-check__sort-toggle');
    if (!btn) return;
    const tabOrder = campaignSortMode === 'tab-order';
    btn.textContent = `Sort: ${campaignSortModeLabel(campaignSortMode)}`;
    btn.setAttribute('aria-pressed', tabOrder ? 'true' : 'false');
    btn.title = tabOrder
      ? 'Switch to alphabetical campaign column order'
      : 'Switch to browser tab order for campaign columns';
  }

  function toggleCampaignSortMode() {
    campaignSortMode = campaignSortMode === 'tab-order' ? 'name' : 'tab-order';
    saveGemmaCheckViewPref(CAMPAIGN_SORT_STORAGE_KEY, campaignSortMode);
    updateCampaignSortToggleUi();
    renderTableFromCache();
  }

  function updateTokenDisplayToggleUi() {
    const btn = modalEl && modalEl.querySelector('.gem-gemma-check__token-toggle');
    if (!btn) return;
    const raw = tokenDisplayMode === 'raw';
    btn.textContent = raw ? 'Tokens: Code' : 'Tokens: Labels';
    btn.setAttribute('aria-pressed', raw ? 'true' : 'false');
    btn.title = raw
      ? 'Show human-readable token labels in the table'
      : 'Show raw token code in the table';
  }

  function toggleTokenDisplayMode() {
    tokenDisplayMode = tokenDisplayMode === 'raw' ? 'label' : 'raw';
    saveGemmaCheckViewPref(TOKEN_DISPLAY_STORAGE_KEY, tokenDisplayMode);
    updateTokenDisplayToggleUi();
    renderTableFromCache();
  }

  function buildColumnModel(groups) {
    /** @type {{ group: object, langKey: string, groupIndex: number, error: boolean, isFirstInGroup: boolean, isLastInGroup: boolean }[]} */
    const columns = [];
    groups.forEach((group, groupIndex) => {
      if (!group.ok) {
        columns.push({
          group,
          langKey: '',
          groupIndex,
          error: true,
          isFirstInGroup: true,
          isLastInGroup: true,
        });
        return;
      }
      const keys = group.languageKeys || [];
      if (!keys.length) {
        columns.push({
          group,
          langKey: '',
          groupIndex,
          error: true,
          isFirstInGroup: true,
          isLastInGroup: true,
        });
        return;
      }
      keys.forEach((langKey, langIndex) => {
        columns.push({
          group,
          langKey,
          groupIndex,
          error: false,
          isFirstInGroup: langIndex === 0,
          isLastInGroup: langIndex === keys.length - 1,
        });
      });
    });
    return columns;
  }

  function groupSpans(groups) {
    return groups.map((g) => {
      if (!g.ok || !(g.languageKeys && g.languageKeys.length)) return 1;
      return g.languageKeys.length;
    });
  }

  function variableConfigurationsFromCampaign(campaign) {
    const resources = campaign && campaign.template_resources;
    const configs = resources && resources.variable_configurations;
    return Array.isArray(configs) ? configs : [];
  }

  /** Maps style-setting ids (e.g. linkoffer) to backpack display_name labels. */
  function buildVariableDisplayNameMap(groups) {
    const map = {};
    (Array.isArray(groups) ? groups : []).forEach((group) => {
      if (!group || !group.ok || !group.campaign) return;
      variableConfigurationsFromCampaign(group.campaign).forEach((cfg) => {
        if (!cfg || typeof cfg !== 'object') return;
        const id = String(cfg.id || '').trim();
        if (!id || map[id]) return;
        const displayName = String(
          cfg.display_name != null ? cfg.display_name : cfg.displayName || ''
        );
        if (displayName) map[id] = displayName;
      });
    });
    return map;
  }

  function collectVariableKeys(groups, displayNameById) {
    const labels = displayNameById && typeof displayNameById === 'object' ? displayNameById : {};
    const keys = new Set();
    (Array.isArray(groups) ? groups : []).forEach((g) => {
      if (!g.ok || !g.campaign || !g.campaign.contents) return;
      Object.keys(g.campaign.contents).forEach((loc) => {
        const variables = g.campaign.contents[loc] && g.campaign.contents[loc].variables;
        if (!variables || typeof variables !== 'object') return;
        Object.keys(variables).forEach((k) => {
          if (labels[k]) keys.add(k);
        });
      });
    });
    return Array.from(keys).sort((a, b) =>
      String(labels[a] || '').localeCompare(String(labels[b] || ''), undefined, {
        sensitivity: 'base',
      })
    );
  }

  function isMasterLocaleForGroup(group, langKey) {
    if (!group || !group.ok || !group.campaign || !langKey) return false;
    const master = String(group.campaign.master_locale || '').trim();
    return !!master && master === String(langKey).trim();
  }

  function renderLanguageHeadLabel(col) {
    const label = escapeHtml(localeLabel(col.langKey) || col.langKey);
    if (!isMasterLocaleForGroup(col.group, col.langKey)) return label;
    return (
      '<span class="gem-gemma-check__lang-head-inner">' +
      '<span class="gem-gemma-check__master-locale-dot" title="Master locale" aria-hidden="true"></span>' +
      `<span class="gem-gemma-check__lang-head-text">${label}</span>` +
      '<span class="gem-gemma-check__sr-only"> (master locale)</span>' +
      '</span>'
    );
  }

  function localeLabel(key) {
    const k = String(key || '').trim();
    if (typeof window.gemGetCampaignLanguages === 'function') {
      const match = window.gemGetCampaignLanguages().find((entry) => entry && entry.value === k);
      if (match && match.label) return String(match.label);
    }
    return k;
  }

  function getEmailBasics(campaign, langKey) {
    const content = campaign && campaign.contents && campaign.contents[langKey];
    return (content && content.email_basics) || {};
  }

  function getBlockCount(campaign, langKey) {
    const content = campaign && campaign.contents && campaign.contents[langKey];
    const blocks = content && content.blocks;
    return Array.isArray(blocks) ? blocks.length : 0;
  }

  function getVariableValue(campaign, langKey, varKey) {
    const content = campaign && campaign.contents && campaign.contents[langKey];
    const variables = content && content.variables;
    if (!variables || !Object.prototype.hasOwnProperty.call(variables, varKey)) return '—';
    return formatCellText(variables[varKey]);
  }

  function sectionTitle(sectionId) {
    return CHECK_ROW_SECTION_LABELS[sectionId] || '';
  }

  function renderSectionSpacerRow(dataColumnCount) {
    const span = Math.max(1, Number(dataColumnCount) || 1);
    return (
      '<tr class="gem-gemma-check__section-spacer" aria-hidden="true">' +
      '<th class="gem-gemma-check__section-spacer-label" scope="row"></th>' +
      `<td class="gem-gemma-check__section-spacer-fill" colspan="${span}"></td>` +
      '</tr>'
    );
  }

  function renderSectionHeaderRow(sectionId, dataColumnCount) {
    const title = sectionTitle(sectionId);
    if (!title) return '';
    const span = Math.max(1, Number(dataColumnCount) || 1);
    return (
      '<tr class="gem-gemma-check__section-row">' +
      `<th class="gem-gemma-check__section-label" scope="row">${escapeHtml(title)}</th>` +
      `<td class="gem-gemma-check__section-fill" colspan="${span}"></td>` +
      '</tr>'
    );
  }

  function gemCheckRefreshTabId(group) {
    if (!group || group.tabId == null) return '';
    return String(group.tabId);
  }

  function visibleCheckGroups(groups) {
    return (Array.isArray(groups) ? groups : []).filter((group) => {
      const tabId = gemCheckRefreshTabId(group);
      return !tabId || !hiddenCheckTabIds.has(tabId);
    });
  }

  function renderCampaignHeadHtml(group, span, headClasses) {
    const name = escapeHtml(group.campaignName || group.tabTitle || 'Campaign');
    const titleAttr = escapeHtml(String(group.campaignName || group.tabTitle || 'Campaign'));
    const tabId = gemCheckRefreshTabId(group);
    const tabAttr = tabId ? ` data-gem-check-tab-id="${escapeHtml(tabId)}"` : '';
    const currentAttr = group.isCurrentTab ? ' data-gem-check-is-current="true"' : '';
    const disabled = !tabId ? ' disabled' : '';
    return (
      `<th class="${headClasses.join(' ')}" colspan="${span}"${tabAttr}${currentAttr}>` +
      '<div class="gem-gemma-check__campaign-head-inner">' +
      `<span class="gem-gemma-check__campaign-title" title="${titleAttr}">${name}</span>` +
      '<span class="gem-gemma-check__campaign-head-actions">' +
      `<button type="button" class="gem-gemma-check__campaign-head-btn gem-gemma-check__campaign-overflow-btn" ` +
      `aria-label="Campaign actions" aria-haspopup="menu"${disabled}>` +
      '<span class="gem-gemma-check__campaign-overflow-icon" aria-hidden="true"></span>' +
      '</button>' +
      `<button type="button" class="gem-gemma-check__campaign-head-btn gem-gemma-check__campaign-hide-btn" ` +
      `aria-label="Hide from Gemma Check"${tabId ? ` data-gem-check-hide-tab="${escapeHtml(tabId)}"` : ' disabled'}>` +
      '<span class="gem-gemma-check__campaign-eye-icon" aria-hidden="true"></span>' +
      '</button>' +
      '</span>' +
      '</div>' +
      '</th>'
    );
  }

  function closeBackpackModal() {
    if (backpackModalEl) {
      if (typeof window.gemLayerRelease === 'function') {
        window.gemLayerRelease(backpackModalEl);
      }
      backpackModalEl.remove();
      backpackModalEl = null;
    }
  }

  function openBackpackModal(group) {
    if (!modalEl) return;
    closeCampaignHeadMenu();
    closeBackpackModal();
    const panel = modalEl.querySelector('.gem-gemma-check__panel');
    if (!panel) return;

    const campaignName = gemCheckGroupDisplayName(group);
    const jsonText = formatBackpackJson(backpackPayloadForGroup(group));

    backpackModalEl = document.createElement('div');
    backpackModalEl.className = 'gem-gemma-check__backpack-modal gem-welcome-modal';
    backpackModalEl.setAttribute('role', 'dialog');
    backpackModalEl.setAttribute('aria-modal', 'true');
    backpackModalEl.setAttribute('aria-label', 'Campaign backpack');

    backpackModalEl.innerHTML =
      '<div class="gem-gemma-check__backpack-panel gem-welcome-modal__panel">' +
      '<header class="gem-gemma-check__backpack-header">' +
      '<div class="gem-gemma-check__backpack-header-text">' +
      '<h3 class="gem-gemma-check__backpack-title">Campaign backpack</h3>' +
      `<p class="gem-gemma-check__backpack-subtitle">${escapeHtml(campaignName)}</p>` +
      '</div>' +
      '<button type="button" class="e-btn e-btn-borderless e-btn-onlyicon gem-gemma-check__backpack-close" aria-label="Close backpack" title="Close">✕</button>' +
      '</header>' +
      `<pre class="gem-gemma-check__backpack-json gem-scrollable">${escapeHtml(jsonText)}</pre>` +
      '<footer class="gem-gemma-check__backpack-footer">' +
      '<button type="button" class="e-btn gem-gemma-check__backpack-copy">Copy JSON</button>' +
      '<button type="button" class="e-btn e-btn-primary gem-gemma-check__backpack-done">Close</button>' +
      '</footer>' +
      '</div>';

    const close = () => closeBackpackModal();
    backpackModalEl.addEventListener('click', (event) => {
      if (event.target === backpackModalEl) close();
    });
    backpackModalEl.querySelector('.gem-gemma-check__backpack-close')?.addEventListener('click', close);
    backpackModalEl.querySelector('.gem-gemma-check__backpack-done')?.addEventListener('click', close);
    backpackModalEl.querySelector('.gem-gemma-check__backpack-copy')?.addEventListener('click', async () => {
      const pre = backpackModalEl.querySelector('.gem-gemma-check__backpack-json');
      const text = pre ? pre.textContent : jsonText;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          throw new Error('clipboard_unavailable');
        }
        if (typeof window.gemShowToast === 'function') {
          window.gemShowToast('Copied backpack JSON.', { type: 'success', durationMs: 1800 });
        }
      } catch (_) {
        if (typeof window.gemShowToast === 'function') {
          window.gemShowToast('Could not copy JSON to the clipboard.', { type: 'error' });
        }
      }
    });

    panel.appendChild(backpackModalEl);
    if (typeof window.gemLayerRaise === 'function') {
      window.gemLayerRaise(backpackModalEl, { tier: 'modal' });
    }
  }

  function closeCampaignHeadMenu() {
    if (campaignHeadMenuDismiss) {
      document.removeEventListener('click', campaignHeadMenuDismiss, true);
      document.removeEventListener('scroll', campaignHeadMenuDismiss, true);
      campaignHeadMenuDismiss = null;
    }
    if (campaignHeadMenuAnchor) {
      campaignHeadMenuAnchor.classList.remove('gem-gemma-check__campaign-head--menu-open');
      campaignHeadMenuAnchor = null;
    }
    if (campaignHeadMenuEl) {
      campaignHeadMenuEl.remove();
      campaignHeadMenuEl = null;
    }
  }

  function openCampaignHeadMenu(anchorTh, overflowBtn) {
    closeCampaignHeadMenu();
    if (!anchorTh || !overflowBtn) return;
    const tabId = anchorTh.getAttribute('data-gem-check-tab-id') || '';
    const isCurrent = anchorTh.getAttribute('data-gem-check-is-current') === 'true';

    const menu = document.createElement('div');
    menu.className =
      'gem-overflow-menu gem-overflow-menu--open gem-overflow-menu--floating gem-gemma-check__campaign-menu';
    menu.setAttribute('role', 'menu');

    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'gem-overflow-menu-item';
    item.setAttribute('role', 'menuitem');
    item.textContent = 'Switch to tab';
    if (isCurrent || !tabId) {
      item.disabled = true;
    } else {
      item.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeCampaignHeadMenu();
        void focusGemmaCheckTab(tabId).then((res) => {
          if (res.ok || typeof window.gemShowToast !== 'function') return;
          window.gemShowToast('Could not switch to that tab. It may have been closed.', { type: 'error' });
          // Toasts share the modal layer, so lift this one above Gemma Check.
          const toasts = document.getElementById('gem-toast-container');
          if (toasts && typeof window.gemLayerRaise === 'function') {
            window.gemLayerRaise(toasts, { tier: 'toast' });
          }
        });
      });
    }
    menu.appendChild(item);

    if (isDeveloperDebugEnabled()) {
      const backpackItem = document.createElement('button');
      backpackItem.type = 'button';
      backpackItem.className = 'gem-overflow-menu-item';
      backpackItem.setAttribute('role', 'menuitem');
      backpackItem.textContent = 'See backpack';
      backpackItem.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        closeCampaignHeadMenu();
        const group = findCheckGroupByTabId(tabId);
        openBackpackModal(group || { tabId, campaignName: anchorTh.textContent || 'Campaign', ok: false });
      });
      menu.appendChild(backpackItem);
    }

    menu.addEventListener('mousedown', (event) => {
      event.stopPropagation();
    });
    document.body.appendChild(menu);

    const rect = overflowBtn.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    let left = rect.left;
    let top = rect.bottom + 4;
    if (left + menuRect.width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - menuRect.width - 8);
    }
    if (top + menuRect.height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - menuRect.height - 4);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    campaignHeadMenuEl = menu;
    campaignHeadMenuAnchor = anchorTh;
    anchorTh.classList.add('gem-gemma-check__campaign-head--menu-open');

    campaignHeadMenuDismiss = (event) => {
      if (
        event.type === 'click' &&
        (menu.contains(event.target) || overflowBtn.contains(event.target))
      ) {
        return;
      }
      closeCampaignHeadMenu();
    };
    setTimeout(() => {
      document.addEventListener('click', campaignHeadMenuDismiss, true);
      document.addEventListener('scroll', campaignHeadMenuDismiss, true);
    }, 0);
  }

  function focusGemmaCheckTab(tabIdStr) {
    const tabId = Number(tabIdStr);
    if (!Number.isFinite(tabId) || tabId <= 0) return Promise.resolve({ ok: false });
    if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve({ ok: false, error: 'no_runtime' });
    }
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'gemCheckFocusTab', tabId }, (res) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res && typeof res === 'object' ? res : { ok: false, error: 'empty_response' });
      });
    });
  }

  function hideGemmaCheckCampaign(tabIdStr) {
    const tabId = String(tabIdStr || '').trim();
    if (!tabId) return;
    hiddenCheckTabIds.add(tabId);
    closeCampaignHeadMenu();
    renderTableFromCache();
  }

  function renderReadErrorTextOnly() {
    return '<span class="gem-gemma-check__cell-error">Could not read data.</span>';
  }

  function renderGroupReadErrorBanner(group) {
    const tabId = gemCheckRefreshTabId(group);
    const message = '<span class="gem-gemma-check__cell-error">Could not read data.</span>';
    if (!tabId) return message;
    return (
      '<div class="gem-gemma-check__read-error">' +
      message +
      `<button type="button" class="e-btn gem-gemma-check__refresh-btn" data-gem-check-refresh-tab="${escapeHtml(tabId)}">Refresh</button>` +
      '</div>'
    );
  }

  function renderChipsCell(group) {
    const chips = [];
    if (group.isCurrentTab) {
      chips.push('<span class="gem-gemma-check__chip gem-gemma-check__chip--current">Current tab</span>');
    } else {
      chips.push('<span class="gem-gemma-check__chip">Open tab</span>');
    }
    if (group.unsaved) {
      chips.push(
        '<span class="gem-gemma-check__chip gem-gemma-check__chip--unsaved">Unsaved changes</span>'
      );
    }
    return `<div class="gem-gemma-check__chips">${chips.join('')}</div>`;
  }

  function buildRowDefs(variableKeys, displayNameById) {
    const variableLabels =
      displayNameById && typeof displayNameById === 'object' ? displayNameById : {};
    /** @type {{ id: string, label: string, section?: string, colspanGroup?: boolean, render: Function }[]} */
    const rowDefs = [
      {
        id: 'tab-status',
        label: 'Tab status',
        colspanGroup: true,
        render: (_col, group) => {
          if (!group.ok) return renderGroupReadErrorBanner(group);
          return renderChipsCell(group);
        },
      },
      {
        id: 'draft',
        label: 'Draft',
        colspanGroup: true,
        render: (_col, group) => {
          if (!group.ok || !group.campaign) return '<span class="gem-gemma-check__cell-error">—</span>';
          return escapeHtml(formatDraft(!!group.campaign.draft));
        },
      },
      {
        id: 'updated',
        label: 'Updated',
        colspanGroup: true,
        render: (_col, group) => {
          if (!group.ok || !group.campaign) return '<span class="gem-gemma-check__cell-error">—</span>';
          return escapeHtml(formatUpdatedAt(group.campaign.updated_at));
        },
      },
      {
        id: 'subject',
        label: 'Subject',
        section: 'email-basics',
        render: (col) => {
          if (col.error || !col.group.ok) {
            return renderReadErrorTextOnly();
          }
          return wrapGemmaCheckCellTextHtml(
            formatEmailLineDisplayHtml(getEmailBasics(col.group.campaign, col.langKey).subject)
          );
        },
      },
      {
        id: 'preheader',
        label: 'Preheader',
        section: 'email-basics',
        render: (col) => {
          if (col.error || !col.group.ok) {
            return renderReadErrorTextOnly();
          }
          return wrapGemmaCheckCellTextHtml(
            formatEmailLineDisplayHtml(getEmailBasics(col.group.campaign, col.langKey).preheader)
          );
        },
      },
      {
        id: 'from-email',
        label: 'From email',
        section: 'email-basics',
        render: (col) => {
          if (col.error || !col.group.ok) return '—';
          return escapeHtml(formatCellText(getEmailBasics(col.group.campaign, col.langKey).fromemail));
        },
      },
      {
        id: 'from-name',
        label: 'From name',
        section: 'email-basics',
        render: (col) => {
          if (col.error || !col.group.ok) return '—';
          return escapeHtml(formatCellText(getEmailBasics(col.group.campaign, col.langKey).fromname));
        },
      },
      {
        id: 'preflight-errors',
        label: 'Preflight error count',
        section: 'email-basics',
        render: (col) => {
          if (col.error || !col.group.ok) return '—';
          const count = getPreflightIssueCount(col.group, col.langKey);
          if (count <= 0) {
            return '<span class="gem-gemma-check__cell-muted">0</span>';
          }
          return `<span class="gem-gemma-check__cell-preflight-alert">${escapeHtml(String(count))}</span>`;
        },
      },
      {
        id: 'online-version',
        label: 'Online version link',
        section: 'email-basics',
        colspanGroup: true,
        render: (_col, group) => {
          if (!group.ok || !group.campaign) return '—';
          return escapeHtml(formatBool(!!group.campaign.insert_online_version_link));
        },
      },
      {
        id: 'unsubscribe',
        label: 'Unsubscribe link',
        section: 'email-basics',
        colspanGroup: true,
        render: (_col, group) => {
          if (!group.ok || !group.campaign) return '—';
          return escapeHtml(formatBool(!!group.campaign.insert_unsubscribe_link));
        },
      },
    ];

    variableKeys.forEach((varKey) => {
      const label = variableLabels[varKey];
      if (!label) return;
      rowDefs.push({
        id: `var:${varKey}`,
        label: label,
        section: 'variables',
        render: (col) => {
          if (col.error || !col.group.ok) return '—';
          const val = getVariableValue(col.group.campaign, col.langKey, varKey);
          if (val === '—') return '<span class="gem-gemma-check__cell-muted">—</span>';
          if (cellValueUsesTokenMarkup(val)) {
            return wrapGemmaCheckCellMonoHtml(formatRichTextFieldDisplayHtml(val));
          }
          return wrapGemmaCheckCellMonoHtml(plainTextToHighlightedHtml(val));
        },
      });
    });

    customBlockRows.forEach((entry) => {
      const rowId = customRowDefId(entry);
      rowDefs.push({
        id: rowId,
        label: entry.label,
        section: 'block-content',
        render: (col) => {
          if (col.error || !col.group.ok) return '—';
          const mergedHtml = formatBlockContentCellHtml(
            collectBlockFieldValues(col.group.campaign, col.langKey, entry.blockTemplate, entry.contentPath)
          );
          if (!mergedHtml) return '<span class="gem-gemma-check__cell-muted">—</span>';
          return wrapGemmaCheckCellTextHtml(mergedHtml);
        },
      });
    });

    rowDefs.push({
      id: 'block-count',
      label: 'Block count',
      section: 'block-content',
      render: (col) => {
        if (col.error || !col.group.ok) return '—';
        return escapeHtml(String(getBlockCount(col.group.campaign, col.langKey)));
      },
    });

    return rowDefs;
  }

  function buildTableHtml(groups) {
    const normalized = applyCampaignSort(visibleCheckGroups(groups));
    const columns = buildColumnModel(normalized);
    const spans = groupSpans(normalized);
    const variableDisplayNames = buildVariableDisplayNameMap(normalized);
    const variableKeys = collectVariableKeys(normalized, variableDisplayNames);
    const groupCount = normalized.length;
    const rowDefs = buildRowDefs(variableKeys, variableDisplayNames).filter((def) =>
      isRowVisible(def.id)
    );

    if (!columns.length) {
      return '';
    }
    if (!rowDefs.length) {
      return '<p class="gem-gemma-check__empty">No rows are visible. Use <strong>Rows</strong> to choose which fields to show.</p>';
    }

    let head1 = '<tr><th class="gem-gemma-check__row-label" scope="row"> </th>';
    normalized.forEach((g, i) => {
      const span = spans[i] || 1;
      const headClasses = ['gem-gemma-check__campaign-head'];
      const hb = groupBoundaryClass(i);
      const he = groupEndBoundaryClass(i, groupCount);
      if (hb) headClasses.push(hb);
      if (he) headClasses.push(he);
      head1 += renderCampaignHeadHtml(g, span, headClasses);
    });
    head1 += '</tr>';

    let head2 = '<tr><th class="gem-gemma-check__row-label" scope="row">Language</th>';
    columns.forEach((col) => {
      const langClasses = ['gem-gemma-check__lang-head'];
      if (col.isFirstInGroup) {
        const hb = groupBoundaryClass(col.groupIndex);
        if (hb) langClasses.push(hb);
      }
      if (col.isLastInGroup) {
        const he = groupEndBoundaryClass(col.groupIndex, groupCount);
        if (he) langClasses.push(he);
      }
      if (col.error) {
        head2 += `<th class="${langClasses.join(' ')}">—</th>`;
      } else {
        head2 += `<th class="${langClasses.join(' ')}">${renderLanguageHeadLabel(col)}</th>`;
      }
    });
    head2 += '</tr>';

    let body = '';
    let lastSection = null;
    let dataRowStripe = 0;
    rowDefs.forEach((def) => {
      if (def.section) {
        if (def.section !== lastSection) {
          body += renderSectionSpacerRow(columns.length);
          body += renderSectionHeaderRow(def.section, columns.length);
          lastSection = def.section;
        }
      } else {
        lastSection = null;
      }

      const stripeClass = dataRowStripe % 2 === 1 ? ' gem-gemma-check__data-row--alt' : '';
      dataRowStripe += 1;
      body += `<tr class="gem-gemma-check__data-row${stripeClass}" data-gem-check-row="${escapeHtml(def.id)}"><th class="gem-gemma-check__row-label" scope="row">${escapeHtml(def.label)}</th>`;

      if (def.colspanGroup) {
        normalized.forEach((group, groupIndex) => {
          const span = spans[groupIndex] || 1;
          const cell = def.render(null, group);
          const tdClasses = ['gem-gemma-check__group-cell'];
          const gb = groupBoundaryClass(groupIndex);
          const ge = groupEndBoundaryClass(groupIndex, groupCount);
          if (gb) tdClasses.push(gb);
          if (ge) tdClasses.push(ge);
          body += `<td class="${tdClasses.join(' ')}" colspan="${span}">${cell}</td>`;
        });
      } else {
        columns.forEach((col) => {
          const tdClasses = [];
          if (col.isFirstInGroup) {
            const hb = groupBoundaryClass(col.groupIndex);
            if (hb) tdClasses.push(hb);
          }
          if (col.isLastInGroup) {
            const he = groupEndBoundaryClass(col.groupIndex, groupCount);
            if (he) tdClasses.push(he);
          }
          if (
            def.id === 'preflight-errors' &&
            !col.error &&
            col.group.ok &&
            getPreflightIssueCount(col.group, col.langKey) > 0
          ) {
            tdClasses.push('gem-gemma-check__cell-preflight-error');
          }
          body += `<td${tdClasses.length ? ` class="${tdClasses.join(' ')}"` : ''}>${def.render(col)}</td>`;
        });
      }
      body += '</tr>';
    });

    return (
      '<div class="gem-gemma-check__table-wrap">' +
      '<table class="gem-gemma-check__table">' +
      '<thead>' +
      head1 +
      head2 +
      '</thead><tbody>' +
      body +
      '</tbody></table></div>'
    );
  }

  function getRowDefsForPicker() {
    if (!lastCheckGroups) return buildRowDefs([]);
    const groups = lastCheckGroups || [];
    const variableDisplayNames = buildVariableDisplayNameMap(groups);
    const variableKeys = collectVariableKeys(groups, variableDisplayNames);
    return buildRowDefs(variableKeys, variableDisplayNames);
  }

  const CELL_MATCH_HOVER_CLASS = 'gem-gemma-check__cell-match-hover';
  const CELL_MATCH_DIM_CLASS = 'gem-gemma-check__cell-match-dim';

  function normalizeCellMatchKey(cell) {
    return String(cell.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function countMatchingCheckCells(root, key) {
    if (!root || !key) return 0;
    let count = 0;
    root.querySelectorAll('tbody tr.gem-gemma-check__data-row td').forEach((td) => {
      if (normalizeCellMatchKey(td) === key) count += 1;
    });
    return count;
  }

  function getOrCreateMatchCountBadge(modalRoot) {
    const panel = modalRoot && modalRoot.querySelector('.gem-gemma-check__panel');
    if (!panel) return null;
    let badge = panel.querySelector('.gem-gemma-check__match-count');
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'gem-gemma-check__match-count';
      badge.hidden = true;
      badge.setAttribute('aria-hidden', 'true');
      panel.appendChild(badge);
    }
    return badge;
  }

  function hideMatchCountBadge(modalRoot) {
    const badge = modalRoot && modalRoot.querySelector('.gem-gemma-check__match-count');
    if (!badge) return;
    badge.hidden = true;
    badge.textContent = '';
  }

  function positionMatchCountBadge(badge, event) {
    if (!badge || !event) return;
    const offsetX = 20;
    const offsetY = -10;
    const width = badge.offsetWidth || 22;
    const height = badge.offsetHeight || 22;
    let left = event.clientX + offsetX;
    let top = event.clientY - offsetY - height;
    if (left + width > window.innerWidth - 4) left = Math.max(4, event.clientX - offsetX - width);
    if (top < 4) top = event.clientY + offsetY;
    badge.style.left = `${Math.round(left)}px`;
    badge.style.top = `${Math.round(top)}px`;
  }

  function showMatchCountBadge(modalRoot, count, event) {
    const badge = getOrCreateMatchCountBadge(modalRoot);
    if (!badge) return;
    if (!count || count < 2) {
      hideMatchCountBadge(modalRoot);
      return;
    }
    badge.textContent = String(count);
    badge.hidden = false;
    positionMatchCountBadge(badge, event);
  }

  async function refreshGemmaCheckGroup(tabIdStr, triggerBtn) {
    const tabId = Number(tabIdStr);
    if (!Number.isFinite(tabId) || !lastCheckGroups) return;
    const buttons =
      triggerBtn && modalEl
        ? modalEl.querySelectorAll(
            `[data-gem-check-refresh-tab="${CSS.escape(String(tabIdStr))}"]`
          )
        : [];
    buttons.forEach((btn) => {
      btn.disabled = true;
      btn.textContent = 'Refreshing…';
    });
    const result = await new Promise((resolve) => {
      if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve({ ok: false, error: 'no_runtime' });
        return;
      }
      chrome.runtime.sendMessage({ action: 'gemCheckRefreshCampaignTab', tabId }, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(res && typeof res === 'object' ? res : { ok: false, error: 'empty_response' });
      });
    });
    if (!result.ok || !result.group) {
      buttons.forEach((btn) => {
        btn.disabled = false;
        btn.textContent = 'Refresh';
      });
      return;
    }
    lastCheckGroups = normalizeGroupFields(
      lastCheckGroups.map((group) => {
        if (Number(group.tabId) !== tabId) return group;
        return Object.assign({}, result.group, { tabOrder: group.tabOrder });
      })
    );
    renderTableFromCache();
  }

  function bindGemmaCheckRefreshButtons(modalRoot) {
    const wrap = modalRoot && modalRoot.querySelector('.gem-gemma-check__table-wrap');
    if (!wrap || wrap.dataset.gemCheckRefreshBound === '1') return;
    wrap.dataset.gemCheckRefreshBound = '1';
    wrap.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-gem-check-refresh-tab]');
      if (!btn || !wrap.contains(btn)) return;
      event.preventDefault();
      const tabId = btn.getAttribute('data-gem-check-refresh-tab');
      if (!tabId) return;
      void refreshGemmaCheckGroup(tabId, btn);
    });
  }

  function bindGemmaCheckCampaignHeadActions(modalRoot) {
    const wrap = modalRoot && modalRoot.querySelector('.gem-gemma-check__table-wrap');
    if (!wrap || wrap.dataset.gemCheckHeadActionsBound === '1') return;
    wrap.dataset.gemCheckHeadActionsBound = '1';
    wrap.addEventListener('click', (event) => {
      const hideBtn = event.target.closest('[data-gem-check-hide-tab]');
      if (hideBtn && wrap.contains(hideBtn)) {
        event.preventDefault();
        event.stopPropagation();
        hideGemmaCheckCampaign(hideBtn.getAttribute('data-gem-check-hide-tab'));
        return;
      }

      const overflowBtn = event.target.closest('.gem-gemma-check__campaign-overflow-btn');
      if (overflowBtn && wrap.contains(overflowBtn)) {
        event.preventDefault();
        event.stopPropagation();
        if (overflowBtn.disabled) return;
        const headCell = overflowBtn.closest('[data-gem-check-tab-id]');
        if (!headCell) return;
        if (campaignHeadMenuEl && campaignHeadMenuAnchor === headCell) {
          closeCampaignHeadMenu();
          return;
        }
        openCampaignHeadMenu(headCell, overflowBtn);
      }
    });
  }

  function bindGemmaCheckCellMatchHover(modalRoot) {
    const wrap = modalRoot && modalRoot.querySelector('.gem-gemma-check__table-wrap');
    if (!wrap) return;

    let highlightedCells = [];
    let dimmedCells = [];
    let activeMatchKey = null;

    const clearCellMatchHover = () => {
      highlightedCells.forEach((el) => el.classList.remove(CELL_MATCH_HOVER_CLASS));
      dimmedCells.forEach((el) => el.classList.remove(CELL_MATCH_DIM_CLASS));
      highlightedCells = [];
      dimmedCells = [];
      activeMatchKey = null;
      hideMatchCountBadge(modalRoot);
    };

    const applyCellMatchHover = (key, hoveredCell) => {
      const table = wrap.querySelector('.gem-gemma-check__table');
      if (!table) return 0;
      const matches = [];
      table.querySelectorAll('tbody tr.gem-gemma-check__data-row td').forEach((td) => {
        if (normalizeCellMatchKey(td) === key) matches.push(td);
      });
      if (matches.length < 2) return matches.length;
      activeMatchKey = key;
      highlightedCells = matches;
      matches.forEach((td) => td.classList.add(CELL_MATCH_HOVER_CLASS));
      const row = hoveredCell && hoveredCell.closest('tr.gem-gemma-check__data-row');
      if (row) {
        row.querySelectorAll('td').forEach((td) => {
          if (td.classList.contains(CELL_MATCH_HOVER_CLASS)) return;
          td.classList.add(CELL_MATCH_DIM_CLASS);
          dimmedCells.push(td);
        });
      }
      return matches.length;
    };

    wrap.addEventListener('mouseover', (event) => {
      const td = event.target.closest('tbody tr.gem-gemma-check__data-row td');
      if (!td || !wrap.contains(td)) {
        clearCellMatchHover();
        return;
      }
      const key = normalizeCellMatchKey(td);
      if (key === activeMatchKey) {
        showMatchCountBadge(modalRoot, highlightedCells.length || countMatchingCheckCells(wrap, key), event);
        return;
      }
      clearCellMatchHover();
      if (!key) return;
      const matchCount = applyCellMatchHover(key, td);
      showMatchCountBadge(modalRoot, matchCount, event);
    });

    wrap.addEventListener('mousemove', (event) => {
      const badge = modalRoot.querySelector('.gem-gemma-check__match-count');
      if (!badge || badge.hidden) return;
      const td = event.target.closest('tbody tr.gem-gemma-check__data-row td');
      if (!td || !wrap.contains(td)) return;
      positionMatchCountBadge(badge, event);
    });

    wrap.addEventListener('mouseleave', () => {
      clearCellMatchHover();
    });
  }

  function renderTableFromCache() {
    if (!lastCheckGroups || !modalEl) return;
    closeCampaignHeadMenu();
    if (!visibleCheckGroups(lastCheckGroups).length) {
      const hiddenOnly =
        lastCheckGroups.length > 0 && hiddenCheckTabIds.size > 0;
      syncHeaderSummary(lastCheckGroups);
      syncPreflightWarningNotice(null);
      setModalBodyHtml(
        hiddenOnly
          ? '<p class="gem-gemma-check__empty">All campaigns are hidden. Close Gemma Check and open it again to restore the list.</p>'
          : '<p class="gem-gemma-check__empty">No campaign data to display.</p>'
      );
      modalEl?.querySelector('.gem-gemma-check__body')?.classList.add('gem-gemma-check__body--status');
      return;
    }
    const html = buildTableHtml(lastCheckGroups);
    syncHeaderSummary(lastCheckGroups);
    syncPreflightWarningNotice(lastCheckGroups);
    setModalBodyHtml(html || '<p class="gem-gemma-check__empty">No campaign data to display.</p>');
    if (!html) {
      modalEl?.querySelector('.gem-gemma-check__body')?.classList.add('gem-gemma-check__body--status');
    }
    if (html && modalEl) {
      bindGemmaCheckCellMatchHover(modalEl);
      bindGemmaCheckRefreshButtons(modalEl);
      bindGemmaCheckCampaignHeadActions(modalEl);
    }
  }

  function closeRowsPicker() {
    if (rowsPickerEscapeUnsub) {
      rowsPickerEscapeUnsub();
      rowsPickerEscapeUnsub = null;
    }
    if (rowsPickerEl) {
      rowsPickerEl.remove();
      rowsPickerEl = null;
    }
  }

  function renderVisibleRowsListHtml() {
    const rowDefs = getRowDefsForPicker();
    let pickerLastSection = null;
    const listParts = [];
    rowDefs.forEach((def) => {
      if (def.section && def.section !== pickerLastSection) {
        listParts.push(
          `<div class="gem-gemma-check__rows-section-title">${escapeHtml(sectionTitle(def.section))}</div>`
        );
        pickerLastSection = def.section;
      } else if (!def.section) {
        pickerLastSection = null;
      }
      const checked = isRowVisible(def.id) ? ' checked' : '';
      listParts.push(
        '<label class="gem-gemma-check__rows-option">' +
          `<input type="checkbox" data-row-id="${escapeHtml(def.id)}"${checked} />` +
          `<span>${escapeHtml(def.label)}</span>` +
          '</label>'
      );
    });
    return listParts.join('');
  }

  function bindVisibleRowsList(root) {
    if (!root) return;
    root.querySelectorAll('input[data-row-id]').forEach((input) => {
      if (input._gemRowVisibilityBound) return;
      input._gemRowVisibilityBound = true;
      input.addEventListener('change', () => {
        const rowId = String(input.getAttribute('data-row-id') || '').trim();
        if (!rowId) return;
        if (input.checked) hiddenRowIds.delete(rowId);
        else hiddenRowIds.add(rowId);
        saveHiddenRowIds();
        renderTableFromCache();
      });
    });
  }

  function refreshVisibleRowsList(root) {
    const host = root && root.querySelector('.gem-gemma-check__visible-rows-list');
    if (!host) return;
    host.innerHTML = renderVisibleRowsListHtml();
    bindVisibleRowsList(root);
  }

  function openEditRowsPicker() {
    if (!modalEl) return;
    closeRowsPicker();
    const panel = modalEl.querySelector('.gem-gemma-check__panel');
    if (!panel) return;

    rowsPickerEl = document.createElement('div');
    rowsPickerEl.className = 'gem-gemma-check__rows-modal gem-welcome-modal';
    rowsPickerEl.setAttribute('role', 'dialog');
    rowsPickerEl.setAttribute('aria-modal', 'true');
    rowsPickerEl.setAttribute('aria-label', 'Edit rows');

    rowsPickerEl.innerHTML =
      '<div class="gem-gemma-check__rows-panel gem-gemma-check__edit-rows-panel gem-welcome-modal__panel">' +
      '<header class="gem-gemma-check__rows-header">' +
      '<h3 class="gem-gemma-check__rows-title">Edit rows</h3>' +
      '</header>' +
      '<div class="gem-gemma-check__rows-list gem-gemma-check__edit-rows-body">' +
      '<section class="gem-gemma-check__edit-rows-column gem-scrollable">' +
      '<p class="gem-gemma-check__edit-rows-section-title">Visible rows</p>' +
      `<div class="gem-gemma-check__visible-rows-list">${renderVisibleRowsListHtml()}</div>` +
      '</section>' +
      '<section class="gem-gemma-check__edit-rows-column gem-gemma-check__edit-rows-custom gem-scrollable">' +
      '<p class="gem-gemma-check__edit-rows-section-title">Custom rows</p>' +
      '<p class="gem-gemma-check__custom-intro">Pull a field from block <code>content</code> by matching each block’s <code>template</code> id in every language. If several blocks use that template in one email, their values are listed in one cell.</p>' +
      '<div class="gem-gemma-check__custom-form">' +
      '<p class="gem-gemma-check__custom-error" hidden></p>' +
      '<div class="gem-gemma-check__custom-field">' +
      '<label for="gem-gemma-check-custom-label">Row label</label>' +
      '<input id="gem-gemma-check-custom-label" class="e-input variables-editor-input gem-gemma-check__custom-label" type="text" autocomplete="off" placeholder="Fine print" />' +
      '</div>' +
      '<div class="gem-gemma-check__custom-field">' +
      '<label for="gem-gemma-check-custom-template">Block <code>template</code></label>' +
      '<input id="gem-gemma-check-custom-template" class="e-input variables-editor-input gem-gemma-check__custom-block-template" type="text" autocomplete="off" placeholder="65cfdc987179ca9e85000002" spellcheck="false" />' +
      '</div>' +
      '<div class="gem-gemma-check__custom-field">' +
      '<label for="gem-gemma-check-custom-path">Content path</label>' +
      '<input id="gem-gemma-check-custom-path" class="e-input variables-editor-input gem-gemma-check__custom-content-path" type="text" autocomplete="off" placeholder=\'content["fine print"].value\' spellcheck="false" />' +
      '<span class="gem-gemma-check__custom-field-hint">Path is resolved on each block object, starting at <code>content</code>.</span>' +
      '</div>' +
      '<button type="button" class="e-btn e-btn-primary gem-gemma-check__custom-add">Add row</button>' +
      '</div>' +
      '<p class="gem-gemma-check__custom-saved-title">Saved custom rows</p>' +
      `<div class="gem-gemma-check__custom-saved-list">${renderCustomRowsSavedListHtml()}</div>` +
      '</section>' +
      '</div>' +
      '<footer class="gem-gemma-check__rows-footer">' +
      '<button type="button" class="e-btn e-btn-primary gem-gemma-check__rows-done">Done</button>' +
      '</footer>' +
      '</div>';

    rowsPickerEl.addEventListener('click', (e) => {
      if (e.target === rowsPickerEl) closeRowsPicker();
    });
    rowsPickerEl.querySelector('.gem-gemma-check__rows-done')?.addEventListener('click', () => closeRowsPicker());
    bindVisibleRowsList(rowsPickerEl);
    bindCustomRowsPickerForm(rowsPickerEl);

    panel.appendChild(rowsPickerEl);
    if (typeof window.gemLayerRaise === 'function') {
      window.gemLayerRaise(rowsPickerEl, { tier: 'modal' });
    }
  }

  function renderCustomRowsSavedListHtml() {
    if (!customBlockRows.length) {
      return '<p class="gem-gemma-check__custom-saved-empty">No custom rows yet.</p>';
    }
    return customBlockRows
      .map((entry) => {
        const detail = `template ${escapeHtml(entry.blockTemplate)} · ${escapeHtml(entry.contentPath)}`;
        return (
          '<div class="gem-gemma-check__custom-saved-item" data-custom-row-id="' +
          escapeHtml(entry.id) +
          '">' +
          '<div class="gem-gemma-check__custom-saved-meta">' +
          `<p class="gem-gemma-check__custom-saved-label">${escapeHtml(entry.label)}</p>` +
          `<p class="gem-gemma-check__custom-saved-detail">${detail}</p>` +
          '</div>' +
          '<button type="button" class="e-btn gem-gemma-check__custom-remove">Remove</button>' +
          '</div>'
        );
      })
      .join('');
  }

  function bindCustomRowsPickerForm(root) {
    if (!root) return;
    const labelInput = root.querySelector('.gem-gemma-check__custom-label');
    const templateInput = root.querySelector('.gem-gemma-check__custom-block-template');
    const pathInput = root.querySelector('.gem-gemma-check__custom-content-path');
    const errorEl = root.querySelector('.gem-gemma-check__custom-error');
    const savedHost = root.querySelector('.gem-gemma-check__custom-saved-list');

    const showError = (msg) => {
      if (!errorEl) return;
      if (!msg) {
        errorEl.hidden = true;
        errorEl.textContent = '';
        return;
      }
      errorEl.hidden = false;
      errorEl.textContent = msg;
    };

    root.querySelector('.gem-gemma-check__custom-add')?.addEventListener('click', () => {
      const label = String(labelInput && labelInput.value ? labelInput.value : '').trim();
      const blockTemplate = String(
        templateInput && templateInput.value ? templateInput.value : ''
      ).trim();
      const contentPath = String(pathInput && pathInput.value ? pathInput.value : '').trim();
      if (!label || !blockTemplate || !contentPath) {
        showError('Enter a row label, block template id, and content path.');
        return;
      }
      if (!parseBlockContentPath(contentPath).length) {
        showError('Could not parse the content path. Example: content["fine print"].value');
        return;
      }
      showError('');
      customBlockRows.push({
        id: newCustomRowId(),
        label,
        blockTemplate,
        contentPath,
      });
      saveCustomBlockRows();
      if (labelInput) labelInput.value = '';
      if (templateInput) templateInput.value = '';
      if (pathInput) pathInput.value = '';
      if (savedHost) savedHost.innerHTML = renderCustomRowsSavedListHtml();
      bindCustomRowsPickerRemove(root);
      refreshVisibleRowsList(root);
      renderTableFromCache();
    });

    bindCustomRowsPickerRemove(root);
  }

  function bindCustomRowsPickerRemove(root) {
    if (!root) return;
    root.querySelectorAll('.gem-gemma-check__custom-remove').forEach((btn) => {
      if (btn._gemCustomRemoveBound) return;
      btn._gemCustomRemoveBound = true;
      btn.addEventListener('click', () => {
        const item = btn.closest('[data-custom-row-id]');
        const rowId = item && item.getAttribute('data-custom-row-id');
        if (!rowId) return;
        customBlockRows = customBlockRows.filter((entry) => entry.id !== rowId);
        saveCustomBlockRows();
        hiddenRowIds.delete(`custom:${rowId}`);
        saveHiddenRowIds();
        const savedHost = root.querySelector('.gem-gemma-check__custom-saved-list');
        if (savedHost) savedHost.innerHTML = renderCustomRowsSavedListHtml();
        bindCustomRowsPickerRemove(root);
        refreshVisibleRowsList(root);
        renderTableFromCache();
      });
    });
  }

  function gemmaCheckTitleIconSvgHtml() {
    const gem = window.gemNavMenu;
    return (gem && gem.GEM_NAV_ICON_SVGS && gem.GEM_NAV_ICON_SVGS.check) || GEMMA_CHECK_TITLE_ICON_SVG_FALLBACK;
  }

  function ensureModal() {
    if (modalEl) return modalEl;

    modalEl = document.createElement('div');
    modalEl.id = MODAL_ID;
    modalEl.className = 'gem-welcome-modal gem-layer-modal';
    modalEl.innerHTML =
      '<div class="gem-gemma-check__panel gem-welcome-modal__panel" role="dialog" aria-modal="true" aria-label="Gemma Check">' +
      '<header class="gem-gemma-check__header">' +
      '<div class="gem-gemma-check__header-lead">' +
      '<div class="gem-gemma-check__title-group">' +
      `<span class="gem-gemma-check__title-icon" aria-hidden="true">${gemmaCheckTitleIconSvgHtml()}</span>` +
      '<h2 class="gem-gemma-check__title">Gemma Check</h2>' +
      '</div>' +
      '<p class="gem-gemma-check__summary" hidden></p>' +
      '</div>' +
      '<div class="gem-gemma-check__header-actions">' +
      '<button type="button" class="e-btn gem-gemma-check__sort-toggle" aria-pressed="false">Sort: A–Z</button>' +
      '<button type="button" class="e-btn gem-gemma-check__token-toggle" aria-pressed="false">Tokens: Labels</button>' +
      '<button type="button" class="e-btn gem-gemma-check__edit-rows-btn">Edit Rows</button>' +
      '<button type="button" class="e-btn gem-gemma-check__refresh-all-btn">Refresh</button>' +
      '<button type="button" class="e-btn e-btn-borderless e-btn-onlyicon gem-gemma-check__close" aria-label="Close" title="Close">✕</button>' +
      '</div>' +
      '</header>' +
      '<div class="gem-gemma-check__preflight-warning" role="status" hidden></div>' +
      '<div class="gem-gemma-check__body gem-scrollable"></div>' +
      '</div>';

    modalEl.addEventListener('click', (e) => {
      if (e.target === modalEl) closeGemmaCheck();
    });
    modalEl.querySelector('.gem-gemma-check__close')?.addEventListener('click', () => closeGemmaCheck());
    modalEl.querySelector('.gem-gemma-check__sort-toggle')?.addEventListener('click', () => {
      toggleCampaignSortMode();
    });
    modalEl.querySelector('.gem-gemma-check__token-toggle')?.addEventListener('click', () => {
      toggleTokenDisplayMode();
    });
    modalEl.querySelector('.gem-gemma-check__edit-rows-btn')?.addEventListener('click', () =>
      openEditRowsPicker()
    );
    modalEl.querySelector('.gem-gemma-check__refresh-all-btn')?.addEventListener('click', () => {
      void refreshGemmaCheck();
    });

    document.body.appendChild(modalEl);
    return modalEl;
  }

  function setModalBodyHtml(html) {
    const body = modalEl && modalEl.querySelector('.gem-gemma-check__body');
    if (!body) return;
    body.classList.remove('gem-gemma-check__body--status');
    hideMatchCountBadge(modalEl);
    body.innerHTML = html;
  }

  /** @type {{ tabId: number, name: string, state: 'reading'|'done'|'failed', isCurrent?: boolean }[]} */
  let checkLoadCampaigns = [];
  let checkLoadDone = 0;
  let checkLoadTotal = 0;
  let checkLoadPhase = 'finding';
  let checkLoadSlow = false;
  let checkLoadTimer = null;
  let checkCollectInFlight = false;
  let checkCollectGeneration = 0;
  /** @type {Record<string, { name: string, ok: boolean }>} */
  let checkLoadPendingReads = {};

  function clearCheckLoadTimer() {
    if (checkLoadTimer) {
      clearTimeout(checkLoadTimer);
      checkLoadTimer = null;
    }
    checkLoadSlow = false;
  }

  function armCheckLoadSlowTimer() {
    clearCheckLoadTimer();
    checkLoadTimer = setTimeout(() => {
      checkLoadTimer = null;
      if (!modalOpen || checkLoadPhase === 'unsaved') return;
      checkLoadSlow = true;
      renderCheckLoadProgress();
    }, 4000);
  }

  function applyCheckLoadRead(tabId, name, ok) {
    const key = tabId != null ? String(tabId) : '';
    const row = checkLoadCampaigns.find((campaign) => String(campaign.tabId) === key);
    if (!row) {
      if (key) checkLoadPendingReads[key] = { name: String(name || 'Campaign'), ok: !!ok };
      return;
    }
    row.name = String(name || row.name);
    row.state = ok ? 'done' : 'failed';
  }

  function syncCheckLoadDone() {
    checkLoadDone = checkLoadCampaigns.filter((campaign) => campaign.state !== 'reading').length;
  }

  function renderCheckLoadProgress() {
    const body = modalEl && modalEl.querySelector('.gem-gemma-check__body');
    if (!body || !modalOpen) return;

    const total = checkLoadTotal;
    const done = Math.min(checkLoadDone, total || checkLoadDone);
    const failed = checkLoadCampaigns.filter((campaign) => campaign.state === 'failed').length;
    const remaining = Math.max(0, (total || 0) - done);
    let title = 'Finding open campaigns…';
    let detail = '';
    if (checkLoadPhase === 'reading' && total) {
      title = `Reading ${total} campaign${total === 1 ? '' : 's'}`;
      detail = `${done} of ${total} read`;
      if (failed) detail += ` · ${failed} couldn’t be read`;
      if (checkLoadSlow && remaining) {
        detail += ` · Still reading ${remaining} campaign${remaining === 1 ? '' : 's'}…`;
      }
    } else if (checkLoadPhase === 'unsaved') {
      title = total ? `Read ${total} campaign${total === 1 ? '' : 's'}` : 'Reading open campaigns…';
      detail = failed
        ? `${failed} couldn’t be read · Checking for unsaved changes…`
        : 'Checking for unsaved changes…';
    }

    const percent = total ? Math.round((done / total) * 100) : 0;
    const finding = checkLoadPhase === 'finding';
    const list = checkLoadCampaigns
      .map((campaign) => {
        const stateLabel =
          campaign.state === 'done' ? 'Read' : campaign.state === 'failed' ? 'Couldn’t read' : 'Reading…';
        const current = campaign.isCurrent
          ? ' <span class="gem-gemma-check__progress-current">This tab</span>'
          : '';
        return (
          `<li class="gem-gemma-check__progress-item gem-gemma-check__progress-item--${campaign.state}">` +
          `<span class="gem-gemma-check__progress-name">${escapeHtml(campaign.name)}${current}</span>` +
          `<span class="gem-gemma-check__progress-state">${stateLabel}</span>` +
          '</li>'
        );
      })
      .join('');

    body.classList.add('gem-gemma-check__body--status');
    body.innerHTML =
      '<div class="gem-gemma-check__progress" role="status" aria-live="polite">' +
      `<p class="gem-gemma-check__progress-title">${escapeHtml(title)}</p>` +
      (detail ? `<p class="gem-gemma-check__progress-detail">${escapeHtml(detail)}</p>` : '') +
      (finding || total
        ? `<div class="gem-gemma-check__progress-track" aria-hidden="true"><div class="gem-gemma-check__progress-bar${
            finding ? ' gem-gemma-check__progress-bar--indeterminate' : ''
          }" style="width:${finding ? 35 : percent}%"></div></div>`
        : '') +
      (list ? `<ul class="gem-gemma-check__progress-list">${list}</ul>` : '') +
      '</div>';
  }

  function onCheckCollectProgress(msg) {
    if (!modalOpen || !msg || msg.action !== 'gemCheckCollectProgress') return;
    if (msg.phase === 'listed') {
      checkLoadPhase = 'reading';
      checkLoadTotal = Number(msg.total) || 0;
      checkLoadCampaigns = (Array.isArray(msg.campaigns) ? msg.campaigns : []).map((campaign) => ({
        tabId: campaign.tabId,
        name: String(campaign.name || 'Campaign'),
        state: 'reading',
        isCurrent: !!campaign.isCurrent,
      }));
      Object.keys(checkLoadPendingReads).forEach((tabId) => {
        const pending = checkLoadPendingReads[tabId];
        applyCheckLoadRead(tabId, pending.name, pending.ok);
      });
      checkLoadPendingReads = {};
      syncCheckLoadDone();
      armCheckLoadSlowTimer();
    } else if (msg.phase === 'read') {
      checkLoadPhase = 'reading';
      checkLoadTotal = Number(msg.total) || checkLoadTotal;
      applyCheckLoadRead(msg.tabId, msg.name, msg.ok);
      syncCheckLoadDone();
      if (Number.isFinite(Number(msg.done))) checkLoadDone = Math.max(checkLoadDone, Number(msg.done) || 0);
    } else if (msg.phase === 'unsaved') {
      checkLoadPhase = 'unsaved';
      checkLoadDone = checkLoadTotal;
      clearCheckLoadTimer();
    }
    renderCheckLoadProgress();
  }

  function handleGemmaCheckEscapeKey() {
    if (campaignHeadMenuEl) {
      closeCampaignHeadMenu();
      return;
    }
    if (backpackModalEl) {
      closeBackpackModal();
      return;
    }
    if (rowsPickerEl) {
      closeRowsPicker();
      return;
    }
    closeGemmaCheck();
  }

  function closeGemmaCheck() {
    if (!modalEl || !modalOpen) return;
    modalOpen = false;
    checkCollectInFlight = false;
    checkCollectGeneration += 1;
    clearCheckLoadTimer();
    closeCampaignHeadMenu();
    closeBackpackModal();
    closeRowsPicker();
    hiddenCheckTabIds = new Set();
    lastCheckGroups = null;
    lastPreflightByCampaign = null;
    if (escapeUnsub) {
      escapeUnsub();
      escapeUnsub = null;
    }
    if (typeof window.gemLayerRelease === 'function') {
      window.gemLayerRelease(modalEl);
    }
    modalEl.remove();
    modalEl = null;
  }

  function setGemmaCheckRefreshButtonBusy(busy) {
    const btn = modalEl && modalEl.querySelector('.gem-gemma-check__refresh-all-btn');
    if (!btn) return;
    btn.disabled = !!busy;
    btn.textContent = busy ? 'Refreshing…' : 'Refresh';
  }

  function beginGemmaCheckCollectUi() {
    checkLoadCampaigns = [];
    checkLoadDone = 0;
    checkLoadTotal = 0;
    checkLoadPhase = 'finding';
    checkLoadPendingReads = {};
    clearCheckLoadTimer();
    syncHeaderSummary(null);
    syncPreflightWarningNotice(null);
    setGemmaCheckRefreshButtonBusy(true);
    renderCheckLoadProgress();
  }

  function applyGemmaCheckCollectResult(result, preflightByCampaign) {
    lastPreflightByCampaign = preflightByCampaign;
    clearCheckLoadTimer();
    checkCollectInFlight = false;
    setGemmaCheckRefreshButtonBusy(false);
    if (!modalOpen) return;
    if (!result.ok && !(result.groups && result.groups.length)) {
      lastCheckGroups = null;
      syncHeaderSummary(null);
      syncPreflightWarningNotice(null);
      setModalBodyHtml(
        `<p class="gem-gemma-check__empty">${escapeHtml(result.error || 'Could not read open campaigns.')}</p>`
      );
      modalEl?.querySelector('.gem-gemma-check__body')?.classList.add('gem-gemma-check__body--status');
      return;
    }

    const groups = normalizeGroupFields(result.groups);
    if (!groups.length) {
      lastCheckGroups = null;
      syncHeaderSummary(null);
      syncPreflightWarningNotice(null);
      setModalBodyHtml(
        '<p class="gem-gemma-check__empty">No email campaigns are open in Emarsys tabs.</p>'
      );
      modalEl?.querySelector('.gem-gemma-check__body')?.classList.add('gem-gemma-check__body--status');
      return;
    }

    lastCheckGroups = groups;
    renderTableFromCache();
  }

  async function collectAndRenderGemmaCheck() {
    if (checkCollectInFlight) return;
    const generation = ++checkCollectGeneration;
    checkCollectInFlight = true;
    beginGemmaCheckCollectUi();
    const [result, preflightByCampaign] = await Promise.all([
      collectOpenCampaignsFromBackground(),
      loadPreflightAlertsByCampaign(),
    ]);
    if (generation !== checkCollectGeneration || !modalOpen) return;
    applyGemmaCheckCollectResult(result, preflightByCampaign);
  }

  async function refreshGemmaCheck() {
    if (!modalOpen || checkCollectInFlight) return;
    closeCampaignHeadMenu();
    closeBackpackModal();
    closeRowsPicker();
    hiddenCheckTabIds = new Set();
    await collectAndRenderGemmaCheck();
  }

  async function openGemmaCheck() {
    ensureModal();
    modalOpen = true;
    hiddenCheckTabIds = new Set();
    beginGemmaCheckCollectUi();
    await Promise.all([loadHiddenRowIds(), loadCustomBlockRows(), loadGemmaCheckViewPrefs()]);
    if (!modalOpen) return;
    updateCampaignSortToggleUi();
    updateTokenDisplayToggleUi();
    renderCheckLoadProgress();

    if (typeof window.gemLayerRaise === 'function') {
      window.gemLayerRaise(modalEl, { tier: 'modal' });
    }
    if (typeof window.gemLayerBindEscape === 'function') {
      escapeUnsub = window.gemLayerBindEscape(handleGemmaCheckEscapeKey, {
        whileConnected: () => modalOpen && !!modalEl,
      });
    }

    await collectAndRenderGemmaCheck();
  }

  function toggleGemmaCheck() {
    if (modalOpen) closeGemmaCheck();
    else void openGemmaCheck();
  }

  window.gemOpenGemmaCheck = openGemmaCheck;
  window.gemToggleGemmaCheck = toggleGemmaCheck;
  window.gemCloseGemmaCheck = closeGemmaCheck;
  window.gemInjectCheckNavItem = injectCheckNavItem;

  if (chrome && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(applyGemmaCheckViewPrefsFromStorage);
  }

  if (chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.action === 'gemCheckCollectProgress') {
        onCheckCollectProgress(msg);
        return;
      }
      if (!msg || msg.action !== 'gemCheckGetCampaignSnapshot') return;
      void readCampaignSnapshotForTab().then((res) => {
        sendResponse(res);
      });
      return true;
    });
  }

  function buildUi5CheckNavItem(navRoot) {
    const gem = window.gemNavMenu;
    if (!gem) return null;
    const item = gem.buildUi5ActionItem(
      {
        id: CHECK_NAV_ID,
        text: 'Gemma Check',
        icon: 'fact_check',
        iconFallbacks: ['accept', 'checklist', 'curriculum', 'home'],
        className: 'gem-ui5-nav-item--check',
        svgHtml: gem.GEM_NAV_ICON_SVGS && gem.GEM_NAV_ICON_SVGS.check,
        onActivate: (event) => {
          if (event && event.currentTarget) {
            try {
              event.currentTarget.removeAttribute('selected');
              if ('selected' in event.currentTarget) event.currentTarget.selected = false;
            } catch (_) {}
          }
          void openGemmaCheck();
        },
      },
      navRoot
    );
    gem.syncUi5CollapsedAttrs(item, navRoot);
    return item;
  }

  function injectCheckNavItem(host) {
    if (!host || !window.gemNavMenu) return;
    const commandsItem = host.querySelector('#gem-nav-commands-item');
    const settingsItem = host.querySelector('#gem-nav-settings-item');
    const anchor = commandsItem || settingsItem;
    if (!anchor) return;

    let item = host.querySelector(`#${CHECK_NAV_ID}`);
    if (!item) {
      item = buildUi5CheckNavItem(host);
      if (!item) return;
    }
    if (anchor.previousElementSibling !== item) {
      host.insertBefore(item, anchor);
    }
    window.gemNavMenu.syncUi5CollapsedAttrs(item, host);
  }

  function scanForCheckNav(root) {
    const gem = window.gemNavMenu;
    if (!gem) return;
    const { hosts } = gem.getNavHosts(root === document ? document : root);
    hosts.forEach((host) => injectCheckNavItem(host));
  }

  if (typeof window.gemDomWatchSubscribe === 'function') {
    window.gemDomWatchSubscribe((mutations) => {
      let needed = false;
      mutations.forEach((mutation) => {
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          if (
            node.id === CHECK_NAV_ID ||
            node.id === 'gem-nav-settings-item' ||
            node.id === 'gem-nav-commands-item' ||
            node.id === 'gem-nav-recent-campaigns-item' ||
            node.id === 'gem-nav-bookmarks-item' ||
            node.id === 'gem-nav-notes-item' ||
            (node.matches && node.matches('ui5-side-navigation-ds-nav'))
          ) {
            needed = true;
            return;
          }
          if (node.querySelectorAll) {
            if (
              node.querySelector(`#${CHECK_NAV_ID}`) ||
              node.querySelector('#gem-nav-commands-item') ||
              node.querySelector('ui5-side-navigation-ds-nav')
            ) {
              needed = true;
            }
          }
        });
      });
      if (needed) scanForCheckNav(document);
    });
  }

  scanForCheckNav(document);
})();