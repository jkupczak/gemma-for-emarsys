// campaign-draft-data.js
// Page-level script that intercepts fetch and XHR responses to the Emarsys
// draft endpoint, extracts campaign block data per language, and relays it
// back to the content script via postMessage for storage.
(function () {
  const DRAFT_URL_PATTERN = /\/api\/multilanguage-campaigns\/[^/]+\/draft/;
  const HANDSHAKE_URL_PATTERN = /\/api\/handshake\/token\/campaigns\/([^/?#]+)/;
  const RECIPIENTS_SEGMENTS_PATTERN = /\/api\/recipients\/segments(?:[/?#]|$)/;
  const RECIPIENTS_SEGMENTS_URL = 'https://content-blocks.gservice.emarsys.net/api/recipients/segments';
  const nativeFetch = window.fetch.bind(window);

  window.__gemContentBlocksSnapshots = window.__gemContentBlocksSnapshots || {};
  window.__gemContentBlocksAuthToken = window.__gemContentBlocksAuthToken || '';

  const DRAFT_FILL_REQUEST = 'gem-draft-fill-save-request';
  const DRAFT_FILL_RESPONSE = 'gem-draft-fill-save-response';
  const DRAFT_UNDO_REQUEST = 'gem-draft-fill-undo-request';
  const DRAFT_UNDO_RESPONSE = 'gem-draft-fill-undo-response';
  const DRAFT_UNDO_STATE_REQUEST = 'gem-draft-fill-undo-state-request';
  const DRAFT_UNDO_STATE_RESPONSE = 'gem-draft-fill-undo-state-response';
  const SKELETON_REQUEST = 'gem-draft-skeleton-request';
  const SKELETON_RESPONSE = 'gem-draft-skeleton-response';
  const BLOCK_COPY_REQUEST = 'gem-block-copy-request';
  const BLOCK_COPY_RESPONSE = 'gem-block-copy-response';
  const BLOCK_PASTE_REQUEST = 'gem-block-paste-request';
  const BLOCK_PASTE_RESPONSE = 'gem-block-paste-response';
  const TEMPLATE_REQUEST = 'gem-campaign-template-request';
  const TEMPLATE_RESPONSE = 'gem-campaign-template-response';
  const LIVE_BLOCKS_REQUEST = 'gem-live-blocks-request';
  const LIVE_BLOCKS_RESPONSE = 'gem-live-blocks-response';
  const VARIABLE_COPY_REQUEST = 'gem-campaign-variable-copy-request';
  const VARIABLE_COPY_RESPONSE = 'gem-campaign-variable-copy-response';
  const VARIABLE_PASTE_REQUEST = 'gem-campaign-variable-paste-request';
  const VARIABLE_PASTE_RESPONSE = 'gem-campaign-variable-paste-response';
  const VARIABLE_DUPLICATE_REQUEST = 'gem-campaign-variable-duplicate-request';
  const VARIABLE_DUPLICATE_RESPONSE = 'gem-campaign-variable-duplicate-response';
  const VARIABLE_UNDO_REQUEST = 'gem-campaign-variable-undo-request';
  const VARIABLE_UNDO_RESPONSE = 'gem-campaign-variable-undo-response';
  const VARIABLE_META_REQUEST = 'gem-campaign-variable-meta-request';
  const VARIABLE_META_RESPONSE = 'gem-campaign-variable-meta-response';
  const FIND_REPLACE_REQUEST = 'gem-find-replace-request';
  const FIND_REPLACE_RESPONSE = 'gem-find-replace-response';
  const UPDATE_MULTILANGUAGE = '[UPDATER]UPDATE_MULTILANGUAGE';
  const UPDATE_CONTENT = '[API]UPDATE_CONTENT';

  let draftFillUndoBody = '';
  let draftFillUndoCampaignId = '';
  let recipientsSegmentsPrefetchPromise = null;

  function cacheCampaignSnapshot(campaignId, data) {
    const id = String(campaignId || '').trim();
    if (!id || !data) return;
    window.__gemContentBlocksSnapshots[id] = data;
    notifySnapshotCached(id, data);
  }

  function notifySnapshotCached(campaignId, data) {
    try {
      window.postMessage({
        source: 'gem-content-blocks-snapshot-cached',
        campaignId: String(campaignId),
        snapshot: data,
      }, '*');
    } catch (_) {}
  }

  function cacheSnapshotFromCampaignPayload(data) {
    try {
      if (!data || !data.campaign) return;
      const campaign = data.campaign;
      if (!campaign.contents) return;

      const suiteCampaignId = campaign.suite_campaign_id != null
        ? String(campaign.suite_campaign_id)
        : '';
      if (suiteCampaignId) {
        cacheCampaignSnapshot(suiteCampaignId, data);
      }
    } catch (_) {}
  }

  function cacheHandshakeResponse(url, data) {
    try {
      const match = String(url || '').match(HANDSHAKE_URL_PATTERN);
      if (!match) return;
      cacheCampaignSnapshot(match[1], data);
    } catch (_) {}
  }

  function getFlippersHeader() {
    try {
      const flippers =
        (window.e && window.e.config && window.e.config.flippers) ||
        (window.contentBlocks && window.contentBlocks.config && window.contentBlocks.config.flippers);
      if (Array.isArray(flippers) && flippers.length) {
        return flippers.join(',');
      }
    } catch (_) {}
    return '';
  }

  function prefetchRecipientsSegmentsCatalog() {
    const token = String(window.__gemContentBlocksAuthToken || '').trim();
    if (!token) return null;
    if (recipientsSegmentsPrefetchPromise) return recipientsSegmentsPrefetchPromise;

    const headers = {
      accept: 'application/json, text/plain, */*',
      authorization: 'Bearer ' + token,
      'x-auth': token,
    };
    const flippers = getFlippersHeader();
    if (flippers) headers.flippers = flippers;

    recipientsSegmentsPrefetchPromise = nativeFetch(RECIPIENTS_SEGMENTS_URL, {
      method: 'GET',
      headers: headers,
      credentials: 'include',
    })
      .then(function (res) {
        if (!res.ok) {
          recipientsSegmentsPrefetchPromise = null;
          return null;
        }
        return res.json();
      })
      .then(function (data) {
        if (data) postRecipientsSegmentsLoaded(data);
        return data;
      })
      .catch(function () {
        recipientsSegmentsPrefetchPromise = null;
        return null;
      });

    return recipientsSegmentsPrefetchPromise;
  }

  function rememberDraftAuth(auth) {
    const token = String(auth || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return;
    const hadToken = String(window.__gemContentBlocksAuthToken || '').trim();
    window.__gemContentBlocksAuthToken = token;
    if (!hadToken || hadToken !== token) {
      prefetchRecipientsSegmentsCatalog();
    }
  }

  function postRecipientsSegmentsLoaded(data) {
    const segments = Array.isArray(data) ? data : null;
    if (!segments || !segments.length) return;
    try {
      window.postMessage({
        type: 'gem-recipients-segments-loaded',
        segments,
      }, '*');
    } catch (_) {}
  }

  function postDraftSaveRequest(url, body) {
    const text = typeof body === 'string' ? body : '';
    if (!text) return;
    try {
      window.postMessage({
        type: 'gem-draft-save-request',
        url: String(url || ''),
        body: text,
      }, '*');
      console.log('[Gem][DraftData] Draft save request captured — bytes:', text.length);
    } catch (_) {}
  }

  async function readDraftRequestBody(args) {
    try {
      const req = args[0];
      const init = args[1] && typeof args[1] === 'object' ? args[1] : null;
      const method = String(
        (init && init.method) || (req instanceof Request ? req.method : 'GET') || 'GET'
      ).toUpperCase();
      if (method !== 'PUT' && method !== 'POST') return '';

      const initBody = init ? init.body : undefined;
      if (typeof initBody === 'string') return initBody;
      if (typeof URLSearchParams !== 'undefined' && initBody instanceof URLSearchParams) {
        return initBody.toString();
      }
      if (typeof Blob !== 'undefined' && initBody instanceof Blob && typeof initBody.text === 'function') {
        return await initBody.text();
      }
      if (req instanceof Request) {
        return await req.clone().text();
      }
    } catch (_) {}
    return '';
  }

  function readXhrSendBody(rawBody) {
    try {
      if (typeof rawBody === 'string') return rawBody;
      if (typeof URLSearchParams !== 'undefined' && rawBody instanceof URLSearchParams) {
        return rawBody.toString();
      }
    } catch (_) {}
    return '';
  }

  function readAuthHeaderFromFetchArgs(args) {
    try {
      const init = args[1] || {};
      if (args[0] instanceof Request) {
        const auth = args[0].headers.get('authorization') || args[0].headers.get('Authorization');
        return auth ? String(auth).replace(/^Bearer\s+/i, '').trim() : '';
      }

      const headers = init.headers || {};
      if (typeof Headers !== 'undefined' && headers instanceof Headers) {
        const auth = headers.get('authorization') || headers.get('Authorization');
        return auth ? String(auth).replace(/^Bearer\s+/i, '').trim() : '';
      }

      const auth = headers.authorization || headers.Authorization;
      return auth ? String(auth).replace(/^Bearer\s+/i, '').trim() : '';
    } catch (_) {
      return '';
    }
  }

  function getSelectedLanguage() {
    try {
      const selector = document.querySelector('vce-languages-selector');
      if (!selector) return null;
      try {
        const hidden = selector.querySelector('input[type="hidden"]');
        if (hidden && hidden.value) return String(hidden.value).trim();
      } catch (_) {}
      const selected = selector.querySelector('e-select-option[selected="true"]');
      if (selected && selected.getAttribute('value')) return selected.getAttribute('value');
      const opts = selector.querySelectorAll('e-select-option');
      for (let i = 0; i < opts.length; i += 1) {
        const opt = opts[i];
        const sel = opt.getAttribute && opt.getAttribute('selected');
        if (sel === 'true' || sel === 'selected' || (sel === '' && opt.hasAttribute('selected'))) {
          const value = opt.getAttribute('value');
          if (value) return value;
        }
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function getImageAltOverridesRoot() {
    try {
      const top = window.top || window;
      return top.__gemImageAltOverrides || {};
    } catch (_) {
      return window.__gemImageAltOverrides || {};
    }
  }

  function gemDraftBlockIdMatches(blockId, targetBlockId) {
    const a = String(blockId || '');
    const b = String(targetBlockId || '');
    if (!a || !b) return false;
    return a === b || a.indexOf(b) === 0 || b.indexOf(a) === 0;
  }

  function applyImageAltOverrideToField(field, alt) {
    if (!field || typeof field !== 'object') return false;
    if (!field.attributes || typeof field.attributes !== 'object') {
      try {
        field.attributes = {};
      } catch (_) {
        return false;
      }
    }
    const nextAlt = alt == null ? '' : String(alt);
    // A missing ALT is not the same as an empty one: the template default shows instead.
    if (field.attributes.alt != null && String(field.attributes.alt) === nextAlt) return false;
    try {
      field.attributes.alt = nextAlt;
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Blocks an ALT edit may touch. Prefer an exact id; accept a shortened id only
   * when it is unambiguous. Never widen to unrelated blocks: blocks built from the
   * same template share e-editable names.
   */
  function findImageAltBlocks(blocks, blockId, eEditable) {
    const list = (blocks || []).filter((block) => block && typeof block === 'object');
    const id = blockId != null ? String(blockId) : '';
    if (id) {
      const exact = list.filter((block) => block._id != null && String(block._id) === id);
      if (exact.length) return exact;
      const loose = list.filter((block) => gemDraftBlockIdMatches(block._id, id));
      return loose.length === 1 ? loose : [];
    }
    const holders = list.filter((block) => {
      const field = block.content && block.content[eEditable];
      return !!field && typeof field === 'object';
    });
    return holders.length === 1 ? holders : [];
  }

  function setImageAltOnBlock(block, eEditable, alt) {
    if (!block.content || typeof block.content !== 'object') block.content = {};
    const field = block.content[eEditable];
    if (!field || typeof field !== 'object') {
      block.content[eEditable] = { attributes: { alt: String(alt) }, hide_on_mobile: false };
      return true;
    }
    return applyImageAltOverrideToField(field, alt);
  }

  function applyImageAltOverridesToCampaignContents(contents, overridesRoot) {
    if (!contents || typeof contents !== 'object' || !overridesRoot) return 0;
    let applied = 0;

    Object.keys(overridesRoot).forEach((langKey) => {
      const bucket = overridesRoot[langKey];
      if (!bucket || typeof bucket !== 'object') return;
      let entry = contents[langKey];
      if (!entry && langKey) {
        const norm = String(langKey).toLowerCase().replace(/_/g, '-');
        const fuzzy = Object.keys(contents).find(
          (k) => String(k).toLowerCase().replace(/_/g, '-') === norm
        );
        if (fuzzy) entry = contents[fuzzy];
      }
      if (!entry || !Array.isArray(entry.blocks)) return;

      Object.keys(bucket).forEach((overrideKey) => {
        const row = bucket[overrideKey];
        if (!row || row.eEditable == null || row.alt == null) return;
        const eEditable = String(row.eEditable);
        const blockId = row.blockId != null ? String(row.blockId) : '';

        findImageAltBlocks(entry.blocks, blockId, eEditable).forEach((block) => {
          if (setImageAltOnBlock(block, eEditable, String(row.alt))) applied += 1;
        });
      });
    });

    return applied;
  }

  function patchDraftPayloadWithImageAltOverrides(bodyText) {
    const text = typeof bodyText === 'string' ? bodyText : '';
    if (!text) return bodyText;
    const overridesRoot = getImageAltOverridesRoot();
    if (!overridesRoot || !Object.keys(overridesRoot).length) return bodyText;

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      return bodyText;
    }

    const campaign = campaignFromDraftPayload(parsed);
    if (!campaign || !campaign.contents) return bodyText;

    const applied = applyImageAltOverridesToCampaignContents(campaign.contents, overridesRoot);
    if (!applied) return bodyText;

    try {
      console.log('[Gem][DraftData] Merged image ALT overrides into draft payload — fields:', applied);
      return JSON.stringify(parsed);
    } catch (_) {
      return bodyText;
    }
  }

  // Slim blocks for chrome.storage.local; keep template + full targeting for panel/overlay fallback.
  function getHideOnMobileFlagsFromBlock(block) {
    const flags = [];
    if (!block || typeof block !== "object") return flags;
    if (block.hide_on_mobile === true) {
      flags.push({ level: "block", fieldKey: null });
    }
    const content = block.content;
    if (content && typeof content === "object") {
      Object.keys(content).forEach((fieldKey) => {
        const fieldVal = content[fieldKey];
        if (fieldVal && typeof fieldVal === "object" && fieldVal.hide_on_mobile === true) {
          flags.push({ level: "field", fieldKey });
        }
      });
    }
    return flags;
  }

  function slimBlockForDraftStorage(block) {
    if (!block || typeof block !== "object") return null;
    const id = block._id;
    if (id === undefined || id === null || String(id).trim() === "") return null;
    const out = { _id: id };
    if (block.template != null) out.template = block.template;
    if (block.targeting) {
      out.targeting = JSON.parse(JSON.stringify(block.targeting));
    }
    const flags = getHideOnMobileFlagsFromBlock(block);
    if (flags.some((flag) => flag.level === "block")) {
      out.hide_on_mobile = true;
    }
    const fieldKeys = flags
      .filter((flag) => flag.fieldKey)
      .map((flag) => flag.fieldKey);
    if (fieldKeys.length) {
      out.mobileHiddenFields = fieldKeys;
    }
    return out;
  }

  function extractBlocksByLanguage(contents) {
    const result = {};
    for (const lang of Object.keys(contents)) {
      const langEntry = contents[lang];
      if (langEntry && Array.isArray(langEntry.blocks)) {
        result[lang] = langEntry.blocks.map(slimBlockForDraftStorage).filter(Boolean);
      }
    }
    return result;
  }

  function handleDraftResponse(url, data) {
    try {
      if (!data || !data.campaign) return;
      const campaign = data.campaign;
      if (!campaign.contents || !campaign.suite_campaign_id) return;

      const suiteCampaignId = String(campaign.suite_campaign_id);
      const campaignId = campaign.id != null ? String(campaign.id) : '';
      const updatedAt = campaign.updated_at || null;
      const blocksByLanguage = extractBlocksByLanguage(campaign.contents);
      const selectedLanguage = getSelectedLanguage();

      console.log('[Gem][DraftData] Draft response captured — suite_campaign_id:', suiteCampaignId);

      cacheSnapshotFromCampaignPayload(data);

      window.postMessage({
        type: 'gem-draft-saved',
        suiteCampaignId,
        campaignId,
        updatedAt,
        selectedLanguage,
        blocksByLanguage
      }, '*');
    } catch (_) {}
  }

  // --- Patch fetch ---
  // Important: return the *same* parsed object Emarsys will receive from
  // response.json(), so later body edits can mutate campaign.contents[...] and
  // language switches see our values.
  function attachSharedJson(response, data) {
    if (!response || !data) return response;
    try {
      response.json = async function () {
        return data;
      };
      const originalClone = typeof response.clone === 'function' ? response.clone.bind(response) : null;
      if (originalClone) {
        response.clone = function () {
          const cloned = originalClone();
          return attachSharedJson(cloned, data);
        };
      }
    } catch (_) {}
    return response;
  }

  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = (args[0] instanceof Request) ? args[0].url : String(args[0]);

    if (HANDSHAKE_URL_PATTERN.test(url) || DRAFT_URL_PATTERN.test(url)) {
      rememberDraftAuth(readAuthHeaderFromFetchArgs(args));
    }

    if (DRAFT_URL_PATTERN.test(url)) {
      let requestBody = await readDraftRequestBody(args);
      if (requestBody) {
        const patchedBody = patchDraftPayloadWithImageAltOverrides(requestBody);
        if (patchedBody !== requestBody) {
          requestBody = patchedBody;
          try {
            const init = args[1] && typeof args[1] === 'object' ? { ...args[1] } : {};
            init.method = init.method || (args[0] instanceof Request ? args[0].method : 'PUT');
            init.body = patchedBody;
            if (args[0] instanceof Request) {
              args[0] = new Request(args[0].url, init);
            } else {
              args[1] = init;
            }
          } catch (_) {}
        }
        postDraftSaveRequest(url, requestBody);
      }
    }

    const response = await originalFetch.apply(this, args);
    try {
      if (DRAFT_URL_PATTERN.test(url) || HANDSHAKE_URL_PATTERN.test(url)) {
        try {
          const data = await response.clone().json();
          if (DRAFT_URL_PATTERN.test(url)) {
            handleDraftResponse(url, data);
          } else {
            cacheHandshakeResponse(url, data);
          }
          return attachSharedJson(response, data);
        } catch (_) {
          return response;
        }
      }
      if (RECIPIENTS_SEGMENTS_PATTERN.test(url)) {
        try {
          const data = await response.clone().json();
          postRecipientsSegmentsLoaded(data);
        } catch (_) {}
      }
    } catch (_) {}
    return response;
  };

  // --- Patch XMLHttpRequest ---
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this._gemDraftUrl = (typeof url === 'string') ? url : String(url);
    this._gemDraftMethod = String(method || 'GET').toUpperCase();
    this._gemRequestHeaders = {};
    return originalOpen.call(this, method, url, ...rest);
  };

  const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    this._gemRequestHeaders = this._gemRequestHeaders || {};
    this._gemRequestHeaders[String(name || '').toLowerCase()] = value;
    return originalSetRequestHeader.call(this, name, value);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const url = this._gemDraftUrl || '';

    if (HANDSHAKE_URL_PATTERN.test(url) || DRAFT_URL_PATTERN.test(url)) {
      rememberDraftAuth(this._gemRequestHeaders && this._gemRequestHeaders.authorization);
    }

    if (HANDSHAKE_URL_PATTERN.test(url)) {

      this.addEventListener('load', function () {
        try {
          const data = JSON.parse(this.responseText);
          cacheHandshakeResponse(url, data);
        } catch (_) {}
      });
    }

    if (url && DRAFT_URL_PATTERN.test(url)) {
      const method = String(this._gemDraftMethod || 'GET').toUpperCase();
      if (method === 'PUT' || method === 'POST') {
        let body = readXhrSendBody(args[0]);
        const patchedBody = patchDraftPayloadWithImageAltOverrides(body);
        if (patchedBody !== body) {
          args[0] = patchedBody;
          body = patchedBody;
        }
        postDraftSaveRequest(url, body);
      }

      this.addEventListener('load', function () {
        try {
          const data = JSON.parse(this.responseText);
          handleDraftResponse(url, data);
        } catch (_) {}
      });
    }

    if (url && RECIPIENTS_SEGMENTS_PATTERN.test(url)) {
      this.addEventListener('load', function () {
        try {
          const data = JSON.parse(this.responseText);
          postRecipientsSegmentsLoaded(data);
        } catch (_) {}
      });
    }
    return originalSend.apply(this, args);
  };

  function postDraftFillResponse(requestId, payload) {
    try {
      window.postMessage(Object.assign({ source: DRAFT_FILL_RESPONSE, requestId: requestId }, payload), '*');
    } catch (_) {}
  }

  function campaignFromDraftPayload(parsed) {
    const campaign = parsed && parsed.campaign && typeof parsed.campaign === 'object' && !Array.isArray(parsed.campaign)
      ? parsed.campaign
      : parsed;
    if (!campaign || typeof campaign !== 'object' || Array.isArray(campaign)) return null;
    const contents = campaign.contents;
    const resources = campaign.template_resources;
    if (!contents || typeof contents !== 'object' || Array.isArray(contents)) return null;
    if (!resources || typeof resources !== 'object' || Array.isArray(resources)) return null;
    if (!resources.frame || resources.available_block_templates == null || resources.variable_configurations == null) return null;
    if (typeof campaign.master_locale !== 'string' || !campaign.master_locale) return null;
    return campaign;
  }

  function readStoreState(store) {
    let state = null;
    const sub = store.subscribe(function (next) { state = next; });
    if (sub && typeof sub.unsubscribe === 'function') sub.unsubscribe();
    return state;
  }

  function payloadFromEditorState(state) {
    const core = state && state.core;
    const campaign = core && core.campaign;
    const template = core && core.template;
    if (!campaign || !campaign.contents || typeof campaign.contents !== 'object') return null;
    if (!template || !template.frame) return null;

    const rest = {};
    Object.keys(campaign).forEach(function (key) {
      if (key === 'template' || key === 'business_area_id') return;
      rest[key] = campaign[key];
    });

    return {
      campaign: Object.assign({}, rest, {
        customer_id: core.customerId,
        template_resources: {
          frame: template.frame,
          variable_configurations: template.variableConfigurations,
          available_block_templates: template.availableBlockTemplates,
          template_id: campaign.template,
        },
      }),
    };
  }

  function readLiveDraftPayload() {
    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const payload = payloadFromEditorState(readStoreState(editor.store));
    if (!payload) return { ok: false, error: 'The editor does not have an email loaded yet.' };
    try {
      return {
        ok: true,
        body: JSON.stringify(payload),
        campaignId: payload.campaign && payload.campaign._id != null ? String(payload.campaign._id) : '',
      };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Could not read the email.' };
    }
  }

  function campaignIdFromPayload(payload) {
    const id = payload && payload.campaign && payload.campaign._id;
    return id != null ? String(id) : '';
  }

  function dispatchCampaign(campaign) {
    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    try {
      editor.zone.run(function () {
        editor.store.dispatch({
          type: UPDATE_MULTILANGUAGE,
          payload: { campaign: campaign },
        });
      });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'The editor rejected the payload.' };
    }
    return { ok: true };
  }

  /**
   * Same action Image Properties OK uses. Emarsys always applies it to the selected
   * language, so never call it for an edit that belongs to another one.
   */
  function dispatchUpdateContent(updateInfo) {
    const rows = Array.isArray(updateInfo) ? updateInfo : [];
    if (!rows.length) {
      return { ok: false, error: 'No content updates to apply.' };
    }
    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    try {
      editor.zone.run(function () {
        editor.store.dispatch({
          type: UPDATE_CONTENT,
          payload: { updateInfo: rows },
        });
      });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'The editor rejected the content update.' };
    }
    return { ok: true, updateInfo: rows };
  }

  // `force` includes rows whose ALT already matches, to replay an earlier failed commit.
  function buildImageAltUpdateInfo(matches, target, force) {
    const eEditable = String(target.eEditable);
    const alt = String(target.alt);
    const updateInfo = [];

    matches.forEach(function (block) {
      const field = block.content && block.content[eEditable];
      if (!field || typeof field !== 'object') {
        updateInfo.push({
          blockId: block._id,
          change: {
            contentPath: eEditable,
            newContent: { attributes: { alt: alt }, hide_on_mobile: false },
          },
        });
        return;
      }

      const stored = field.attributes && field.attributes.alt;
      if (!force && stored != null && String(stored) === alt) return;
      // Only the ALT path: replacing the whole field would drop its link and settings.
      updateInfo.push({
        blockId: block._id,
        change: { contentPath: eEditable + '.attributes.alt', newContent: alt },
      });
    });

    return updateInfo;
  }

  function verifyImageAltsStored(afterEntry, targets) {
    return (targets || []).every(function (target) {
      const blocks = findImageAltBlocks(
        afterEntry && afterEntry.blocks,
        target.blockId,
        String(target.eEditable)
      );
      return (
        blocks.length > 0 &&
        blocks.every(function (block) {
          const field = block.content && block.content[String(target.eEditable)];
          return (
            !!(field && field.attributes) && String(field.attributes.alt) === String(target.alt)
          );
        })
      );
    });
  }

  function rememberDraftFillUndo(body, campaignId) {
    draftFillUndoBody = String(body || '');
    draftFillUndoCampaignId = String(campaignId || '');
  }

  function clearDraftFillUndo() {
    draftFillUndoBody = '';
    draftFillUndoCampaignId = '';
  }

  function editorApi() {
    const connector = window.VCE && window.VCE.ApiConnector;
    if (!connector || typeof connector.register !== 'function') return null;
    let api = null;
    connector.register(function (next) { api = next; });
    const store = api && api._store;
    const zone = api && api._campaign && api._campaign._ngZone;
    if (!store || typeof store.dispatch !== 'function') return null;
    if (!zone || typeof zone.run !== 'function') return null;
    return { store: store, zone: zone };
  }

  function loadPastedDraftPayload(bodyText) {
    const body = String(bodyText || '').trim();
    if (!body) return { ok: false, error: 'Paste a draft payload first.' };

    let parsed = null;
    try {
      parsed = JSON.parse(body);
    } catch (_) {
      return { ok: false, error: 'Payload is not valid JSON.' };
    }
    const campaign = campaignFromDraftPayload(parsed);
    if (!campaign) {
      return {
        ok: false,
        error: 'Payload needs campaign.contents, campaign.master_locale, and campaign.template_resources.',
      };
    }

    return commitLoadedCampaign(campaign);
  }

  function commitLoadedCampaign(campaign) {
    const previous = readLiveDraftPayload();
    if (!previous.ok || typeof previous.body !== 'string' || !previous.body) {
      return previous.ok
        ? { ok: false, error: 'The current email could not be saved for undo.', canUndo: !!draftFillUndoBody }
        : Object.assign({ canUndo: !!draftFillUndoBody }, previous);
    }

    let previousCampaign = null;
    try {
      previousCampaign = campaignFromDraftPayload(JSON.parse(previous.body));
    } catch (_) {
      previousCampaign = null;
    }
    if (!previousCampaign) {
      return { ok: false, error: 'The current email could not be saved for undo.', canUndo: !!draftFillUndoBody };
    }

    const loaded = dispatchCampaign(campaign);
    if (!loaded.ok) return Object.assign({ canUndo: !!draftFillUndoBody }, loaded);

    rememberDraftFillUndo(previous.body, previous.campaignId || campaignIdFromPayload({ campaign: previousCampaign }));
    try {
      const editor = editorApi();
      const state = editor && readStoreState(editor.store);
      const locale = state && state.core && state.core.selectedLocale;
      notifyCampaignBlocksChanged(locale);
    } catch (_) {}
    return { ok: true, canUndo: true };
  }

  function newBlockInstanceId(used) {
    let id = '';
    do {
      id = '';
      for (let i = 0; i < 24; i += 1) id += Math.floor(Math.random() * 16).toString(16);
    } while (used.has(id));
    used.add(id);
    return id;
  }

  function copyBlocksFromEditor(blockIds) {
    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const core = state && state.core;
    const campaign = core && core.campaign;
    const locale = core && core.selectedLocale;
    const contents = campaign && campaign.contents && locale && campaign.contents[locale];
    const blocks = contents && Array.isArray(contents.blocks) ? contents.blocks : null;
    if (!blocks) return { ok: false, error: 'The current language does not have any blocks.' };

    const wanted = [];
    const seen = {};
    (Array.isArray(blockIds) ? blockIds : []).forEach(function (id) {
      const key = String(id || '').trim();
      if (!key || seen[key]) return;
      seen[key] = true;
      wanted.push(key);
    });
    if (!wanted.length) return { ok: false, error: 'Select a block to copy.' };

    const byId = {};
    blocks.forEach(function (block) {
      if (block && block._id != null) byId[String(block._id)] = block;
    });
    const copied = [];
    const copiedIds = {};
    blocks.forEach(function (block) {
      if (!block || block._id == null) return;
      const id = String(block._id);
      if (!seen[id] || copiedIds[id] || !byId[id]) return;
      copiedIds[id] = true;
      copied.push(JSON.parse(JSON.stringify(byId[id])));
    });
    if (!copied.length) return { ok: false, error: 'Those blocks are not in the current language.' };

    const templateId = campaign.template != null ? String(campaign.template) : '';
    if (!templateId) return { ok: false, error: 'This email does not have a template id.' };

    return {
      ok: true,
      count: copied.length,
      body: JSON.stringify({
        gemBlockCopy: 1,
        templateId: templateId,
        locale: locale,
        blocks: copied,
      }, null, 2),
    };
  }

  function pasteCopiedBlocks(bodyText, options) {
    options = options || {};
    const body = String(bodyText || '').trim();
    if (!body) return { ok: false, error: 'Paste copied blocks first.' };

    let parsed = null;
    try {
      parsed = JSON.parse(body);
    } catch (_) {
      return { ok: false, error: 'Copied blocks are not valid JSON.' };
    }
    if (!parsed || parsed.gemBlockCopy !== 1 || !Array.isArray(parsed.blocks) || !parsed.blocks.length) {
      return { ok: false, error: 'Paste blocks copied from an email preview.' };
    }

    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const core = state && state.core;
    const live = core && core.campaign;
    const locale = core && core.selectedLocale;
    const destinationTemplate = live && live.template != null ? String(live.template) : '';
    const sourceTemplate = parsed.templateId != null ? String(parsed.templateId) : '';
    if (!sourceTemplate || !destinationTemplate || sourceTemplate !== destinationTemplate) {
      return { ok: false, error: 'These blocks come from an email with a different template.' };
    }

    const payload = payloadFromEditorState(state);
    if (!payload || !payload.campaign) return { ok: false, error: 'The editor does not have an email loaded yet.' };

    let campaign = null;
    try {
      campaign = JSON.parse(JSON.stringify(payload.campaign));
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Could not copy the current email.' };
    }
    const content = campaign.contents && locale && campaign.contents[locale];
    if (!content || !Array.isArray(content.blocks)) {
      return { ok: false, error: 'The current language does not have a block list.' };
    }

    const placement =
      options.placement === 'below' ? 'below' :
      options.placement === 'replace' ? 'replace' : 'above';
    if (placement === 'replace' && !options.anchorId) {
      return { ok: false, error: 'Choose a block to replace.' };
    }

    const used = {};
    content.blocks.forEach(function (block) {
      if (block && block._id != null) used[String(block._id)] = true;
    });
    const usedSet = {
      has: function (id) { return !!used[id]; },
      add: function (id) { used[id] = true; },
    };

    let at = 0;
    if (options.anchorId) {
      const anchor = String(options.anchorId);
      const index = content.blocks.findIndex(function (block) {
        return block && String(block._id) === anchor;
      });
      if (index < 0) return { ok: false, error: 'That block is not in the current language.' };
      if (placement === 'replace') {
        const removed = content.blocks[index];
        if (removed && removed._id != null) delete used[String(removed._id)];
        content.blocks = content.blocks.slice(0, index).concat(content.blocks.slice(index + 1));
        at = index;
      } else {
        at = placement === 'below' ? index + 1 : index;
      }
    }

    const inserted = [];
    parsed.blocks.forEach(function (block) {
      if (!block || typeof block !== 'object' || Array.isArray(block)) return;
      let copy = null;
      try {
        copy = JSON.parse(JSON.stringify(block));
      } catch (_) {
        copy = null;
      }
      if (!copy) return;
      const originalId = copy._id != null ? String(copy._id) : '';
      if (originalId && !usedSet.has(originalId)) usedSet.add(originalId);
      else copy._id = newBlockInstanceId(usedSet);
      inserted.push(copy);
    });
    if (!inserted.length) return { ok: false, error: 'The copied text does not include any blocks.' };

    content.blocks = content.blocks.slice(0, at).concat(inserted, content.blocks.slice(at));
    const loaded = commitLoadedCampaign(campaign);
    if (!loaded.ok) return loaded;
    notifyCampaignBlocksChanged(locale);
    return Object.assign({
      count: inserted.length,
      locale: locale || '',
      blockIds: inserted.map(function (block) { return block && block._id != null ? String(block._id) : ''; }).filter(Boolean),
    }, loaded);
  }

  function notifyCampaignBlocksChanged(locale) {
    try {
      window.postMessage({
        type: 'gem-campaign-blocks-changed',
        locale: locale != null ? String(locale) : null,
      }, '*');
    } catch (_) {}
  }

  function normalizeLocaleKey(value) {
    return String(value || '').toLowerCase().replace(/_/g, '-').trim();
  }

  function imageAltOverrideBuckets(locale) {
    const root = getImageAltOverridesRoot();
    const norm = normalizeLocaleKey(locale);
    return Object.keys(root)
      .filter((key) => key === 'unknown' || normalizeLocaleKey(key) === norm)
      .map((key) => root[key])
      .filter((bucket) => bucket && typeof bucket === 'object');
  }

  function imageAltOverrideKey(target) {
    return (target.blockId != null ? String(target.blockId) : '') + ':' + String(target.eEditable);
  }

  // Overrides are replayed onto the preview and every draft save. Once the store
  // has the ALT they must go, or they would undo later edits to the same image.
  function forgetImageAltOverrides(locale, targets) {
    imageAltOverrideBuckets(locale).forEach((bucket) => {
      targets.forEach((target) => { delete bucket[imageAltOverrideKey(target)]; });
    });
  }

  /**
   * Commit image ALT on the live store. Prefer [API]UPDATE_CONTENT (Image Properties OK).
   * Use UPDATE_MULTILANGUAGE (reloads the preview) if that fails, or if `target.lang`,
   * the language the edit was typed in, is no longer the selected one.
   */
  function commitImageAltsInLiveEditor(rawTargets) {
    const targets = (rawTargets || []).filter((target) => target && target.eEditable && target.alt != null);
    if (!targets.length) return { ok: false, error: 'No image to update.' };

    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const payload = payloadFromEditorState(state);
    if (!payload) return { ok: false, error: 'The editor does not have an email loaded yet.' };

    const contents = payload.campaign.contents;
    const wanted = targets[0].lang || state.core.selectedLocale;
    const locale = Object.keys(contents).find((key) => key === wanted) ||
      Object.keys(contents).find((key) => normalizeLocaleKey(key) === normalizeLocaleKey(wanted));
    if (!locale || !contents[locale] || !Array.isArray(contents[locale].blocks)) {
      return { ok: false, error: 'That language does not have a block list.', locale: wanted || null };
    }

    const blocks = contents[locale].blocks;
    const hadFallback = imageAltOverrideBuckets(locale).some((bucket) =>
      targets.some((target) => !!bucket[imageAltOverrideKey(target)])
    );

    const updateInfo = [];
    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i];
      const matches = findImageAltBlocks(blocks, target.blockId, String(target.eEditable));
      if (!matches.length) {
        return { ok: false, error: 'Could not match the image to one block.', locale: locale };
      }
      updateInfo.push.apply(updateInfo, buildImageAltUpdateInfo(matches, target, hadFallback));
    }

    if (!updateInfo.length) {
      return { ok: true, changed: 0, locale: locale, storeDispatched: false };
    }

    if (locale === state.core.selectedLocale) {
      const contentDispatched = dispatchUpdateContent(updateInfo);
      if (contentDispatched.ok) {
        const after = readStoreState(editor.store);
        const afterEntry =
          after &&
          after.core &&
          after.core.campaign &&
          after.core.campaign.contents &&
          after.core.campaign.contents[locale];
        if (verifyImageAltsStored(afterEntry, targets)) {
          forgetImageAltOverrides(locale, targets);
          notifyCampaignBlocksChanged(locale);
          try {
            console.log(
              '[Gem][DraftData] Image ALT committed via UPDATE_CONTENT — locale:',
              locale,
              'updates:',
              updateInfo.length
            );
          } catch (_) {}
          return {
            ok: true,
            changed: updateInfo.length,
            locale: locale,
            storeDispatched: true,
            dispatchType: UPDATE_CONTENT,
          };
        }
      }
    }

    let campaign = null;
    try {
      campaign = JSON.parse(JSON.stringify(payload.campaign));
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : 'Could not copy the current email.',
      };
    }

    let changed = 0;
    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i];
      const eEditable = String(target.eEditable);
      const matches = findImageAltBlocks(campaign.contents[locale].blocks, target.blockId, eEditable);
      if (!matches.length) {
        return { ok: false, error: 'Could not match the image to one block.', locale: locale };
      }
      matches.forEach(function (block) {
        if (setImageAltOnBlock(block, eEditable, String(target.alt))) changed += 1;
      });
    }

    const dispatched = dispatchCampaign(campaign);
    if (!dispatched.ok) return dispatched;

    const after = readStoreState(editor.store);
    const afterEntry =
      after &&
      after.core &&
      after.core.campaign &&
      after.core.campaign.contents &&
      after.core.campaign.contents[locale];
    if (!verifyImageAltsStored(afterEntry, targets)) {
      return {
        ok: false,
        error: 'The editor did not keep the ALT text.',
        locale: locale,
        storeDispatched: true,
        dispatchType: UPDATE_MULTILANGUAGE,
      };
    }

    forgetImageAltOverrides(locale, targets);
    notifyCampaignBlocksChanged(locale);
    try {
      console.log(
        '[Gem][DraftData] Image ALT committed via UPDATE_MULTILANGUAGE fallback — locale:',
        locale,
        'fields:',
        changed
      );
    } catch (_) {}
    return {
      ok: true,
      changed: changed,
      locale: locale,
      storeDispatched: true,
      dispatchType: UPDATE_MULTILANGUAGE,
    };
  }

  // ------------------------------------------------------------
  // Find and Replace: read and write subject, preview text, body text and image ALT
  // straight in the live store, for any language.
  // ------------------------------------------------------------

  function bodyOverrideBuckets(locale) {
    let root = null;
    try {
      root = (window.top || window).__gemBodyFieldOverrides;
    } catch (_) {
      root = window.__gemBodyFieldOverrides;
    }
    if (!root || typeof root !== 'object') return [];
    const norm = normalizeLocaleKey(locale);
    return Object.keys(root)
      .filter((key) => key === 'unknown' || normalizeLocaleKey(key) === norm)
      .map((key) => root[key])
      .filter((bucket) => bucket && typeof bucket === 'object');
  }

  // Text an earlier screen-only edit (Magic Fill, keyword swap) repaints over the stored text.
  function bodyOverrideHtml(buckets, blockId, field) {
    let html = null;
    buckets.forEach((bucket) => {
      const entry = bucket[blockId + ':' + field];
      if (entry && entry.html != null) html = String(entry.html);
    });
    return html;
  }

  function readFindReplaceState() {
    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const payload = payloadFromEditorState(state);
    if (!payload) return { ok: false, error: 'The editor does not have an email loaded yet.' };
    return {
      ok: true,
      editor: editor,
      payload: payload,
      contents: payload.campaign.contents,
      selectedLocale: state.core.selectedLocale,
      campaignId: campaignIdFromPayload(payload),
      // Translate mode saves only the languages Emarsys itself marked as changed.
      currentOnly: !!(state.config && state.config.editorMode === 'translate'),
    };
  }

  function slimFieldForFindReplace(field) {
    if (!field || typeof field !== 'object') return {};
    const slim = {};
    if (typeof field.value === 'string') slim.value = field.value;
    if (field.attributes && field.attributes.alt != null) slim.alt = String(field.attributes.alt);
    return slim;
  }

  function readFindReplaceSource(rawLocales) {
    const live = readFindReplaceState();
    if (!live.ok) return live;

    const wanted = Array.isArray(rawLocales) ? rawLocales : [];
    const languages = {};
    const templateIds = new Set();
    Object.keys(live.contents).forEach(function (locale) {
      if (!wanted.includes(locale)) return;
      const entry = live.contents[locale] || {};
      const basics = entry.email_basics || {};
      const buckets = bodyOverrideBuckets(locale);
      languages[locale] = {
        subject: String(basics.subject || ''),
        preheader: String(basics.preheader || ''),
        blocks: (Array.isArray(entry.blocks) ? entry.blocks : []).map(function (block, index) {
          const blockId = String(block._id);
          const content = {};
          Object.keys(block.content || {}).forEach(function (key) {
            content[key] = slimFieldForFindReplace(block.content[key]);
          });
          const overrides = {};
          buckets.forEach(function (bucket) {
            Object.keys(bucket).forEach(function (key) {
              const row = bucket[key];
              if (!row || String(row.blockId || '') !== blockId) return;
              overrides[row.eEditable] = bodyOverrideHtml(buckets, blockId, row.eEditable);
            });
          });
          if (block.template != null) templateIds.add(String(block.template));
          return {
            _id: blockId,
            index: index,
            template: block.template,
            html: block.html,
            optionals: block.optionals,
            content: content,
            overrides: overrides,
          };
        }),
      };
    });

    const available = live.payload.campaign.template_resources.available_block_templates;
    return {
      ok: true,
      campaignId: live.campaignId,
      selectedLocale: live.selectedLocale,
      currentOnly: live.currentOnly,
      locales: Object.keys(live.contents),
      languages: languages,
      templates: (Array.isArray(available) ? available : [])
        .filter((template) => template && templateIds.has(String(template._id)))
        .map((template) => ({
          _id: String(template._id),
          name: String(template.name || ''),
          html: template.html,
          optionals: template.optionals,
        })),
    };
  }

  function findReplaceBlock(contents, change) {
    const entry = contents[change.locale];
    const blocks = entry && Array.isArray(entry.blocks) ? entry.blocks : [];
    const atIndex = blocks[change.blockIndex];
    if (atIndex && String(atIndex._id) === change.blockId) return atIndex;
    return blocks.find((block) => block && String(block._id) === change.blockId) || null;
  }

  // undefined = the block or language is gone; null = the field still uses its template default.
  function readFindReplaceValue(contents, change) {
    const entry = contents[change.locale];
    if (!entry) return undefined;
    if (change.kind === 'subject' || change.kind === 'preheader') {
      return String((entry.email_basics || {})[change.kind] || '');
    }
    const block = findReplaceBlock(contents, change);
    if (!block) return undefined;
    const slim = slimFieldForFindReplace(block.content && block.content[change.field]);
    const value = change.kind === 'alt' ? slim.alt : slim.value;
    return value === undefined ? null : value;
  }

  function writeFindReplaceValue(contents, change) {
    const entry = contents[change.locale];
    if (change.kind === 'subject' || change.kind === 'preheader') {
      entry.email_basics = Object.assign({}, entry.email_basics, { [change.kind]: change.after });
      return;
    }
    const block = findReplaceBlock(contents, change);
    if (change.kind === 'alt') {
      setImageAltOnBlock(block, change.field, change.after);
      return;
    }
    if (!block.content || typeof block.content !== 'object') block.content = {};
    block.content[change.field] = Object.assign({}, block.content[change.field], { value: change.after });
  }

  // Emarsys's own content action finds a block by id and reads the field name as a path.
  function canUseContentAction(contents, change) {
    if (change.kind === 'subject' || change.kind === 'preheader') return true;
    if (/[.[\]]/.test(change.field)) return false;
    return contents[change.locale].blocks.filter((block) => String(block._id) === change.blockId).length === 1;
  }

  function dispatchCurrentLanguageChanges(live, changes) {
    const updateInfo = [];
    const actions = [];
    changes.forEach(function (change) {
      if (change.kind === 'subject') {
        actions.push({ type: '[API]CHANGE_SUBJECT', payload: { subject: change.after } });
      } else if (change.kind === 'preheader') {
        actions.push({ type: '[API]CHANGE_PREHEADER', payload: { preheader: change.after } });
      } else if (change.kind === 'alt') {
        const block = findReplaceBlock(live.contents, change);
        updateInfo.push.apply(updateInfo, buildImageAltUpdateInfo(
          [block], { eEditable: change.field, alt: change.after }, true
        ));
      } else {
        updateInfo.push({
          blockId: change.blockId,
          change: { contentPath: change.field + '.value', newContent: change.after },
        });
      }
    });
    if (updateInfo.length) actions.push({ type: UPDATE_CONTENT, payload: { updateInfo: updateInfo } });

    live.editor.zone.run(function () {
      // One batch, so Emarsys's own undo reverts it in one step.
      live.editor.store.dispatch({
        type: '[APP]START_BATCH',
        payload: { id: 'gem-find-replace-' + Date.now(), message: 'Gemma Find and Replace' },
      });
      try {
        actions.forEach((action) => live.editor.store.dispatch(action));
      } finally {
        live.editor.store.dispatch({ type: '[APP]FINISH_BATCH' });
      }
    });
  }

  /**
   * Each change: { locale, kind: subject|preheader|text|alt, blockId, blockIndex, field, stored, after }.
   * `stored` is what the store must still hold. Normally one mismatch stops everything;
   * with `skipStale` (undo) only the fields edited since are left alone.
   */
  function applyFindReplaceChanges(rawChanges, options) {
    const opts = options || {};
    const live = readFindReplaceState();
    if (!live.ok) return live;
    if (opts.campaignId && live.campaignId && opts.campaignId !== live.campaignId) {
      return { ok: false, error: 'The editor is showing a different campaign.' };
    }

    const all = Array.isArray(rawChanges) ? rawChanges : [];
    const changes = all.filter((change) => readFindReplaceValue(live.contents, change) === change.stored);
    const skipped = all.length - changes.length;
    if (skipped && !opts.skipStale) {
      return { ok: false, stale: true, error: 'The email changed in the meantime. Review the changes again.' };
    }
    if (!changes.length) {
      return { ok: false, error: 'Those fields have been edited since, so nothing was changed.' };
    }

    const isCurrent = (change) => change.locale === live.selectedLocale;
    if (live.currentOnly && !changes.every(isCurrent)) {
      return { ok: false, error: 'Emarsys only saves the open language in Translate mode.' };
    }

    const viaActions = changes.filter((change) => isCurrent(change) && canUseContentAction(live.contents, change));
    const viaCampaign = changes.filter((change) => !viaActions.includes(change));

    try {
      if (viaCampaign.length) {
        const campaign = JSON.parse(JSON.stringify(live.payload.campaign));
        viaCampaign.forEach((change) => writeFindReplaceValue(campaign.contents, change));
        const dispatched = dispatchCampaign(campaign);
        if (!dispatched.ok) return dispatched;
      }
      if (viaActions.length) dispatchCurrentLanguageChanges(live, viaActions);
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'The editor rejected the changes.' };
    }

    const after = readFindReplaceState();
    const kept = after.ok
      ? changes.filter((change) => readFindReplaceValue(after.contents, change) === change.after)
      : [];
    kept.forEach(function (change) {
      const key = change.blockId + ':' + change.field;
      if (change.kind === 'text') bodyOverrideBuckets(change.locale).forEach((bucket) => { delete bucket[key]; });
      if (change.kind === 'alt') imageAltOverrideBuckets(change.locale).forEach((bucket) => { delete bucket[key]; });
    });
    notifyCampaignBlocksChanged(live.selectedLocale);

    if (kept.length !== changes.length) {
      return {
        ok: false,
        partial: true,
        kept: kept,
        error: 'The editor did not keep ' + (changes.length - kept.length) + ' of the changes.',
      };
    }
    return { ok: true, kept: kept, skipped: skipped };
  }

  function readLiveSlimBlocks(preferredLang) {
    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const core = state && state.core;
    const campaign = core && core.campaign;
    const locale = String(preferredLang || (core && core.selectedLocale) || '').trim();
    if (!locale) {
      return { ok: false, error: 'The active language is not available yet.' };
    }
    const content = campaign && campaign.contents && campaign.contents[locale];
    const rawBlocks = content && Array.isArray(content.blocks) ? content.blocks : null;
    if (!rawBlocks) {
      return { ok: false, error: 'The current language does not have any blocks.' };
    }
    const blocks = rawBlocks.map(slimBlockForDraftStorage).filter(Boolean);
    const campaignId = campaign && campaign._id != null ? String(campaign._id) : '';
    const suiteCampaignId = campaign && campaign.suite_campaign_id != null
      ? String(campaign.suite_campaign_id)
      : '';
    return {
      ok: true,
      locale,
      campaignId,
      suiteCampaignId,
      blocks,
    };
  }

  function readCurrentTemplateId() {
    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const campaign = state && state.core && state.core.campaign;
    const templateId = campaign && campaign.template != null ? String(campaign.template) : '';
    if (!templateId) return { ok: false, error: 'This email does not have a template id.' };
    const campaignId = campaign && campaign._id != null ? String(campaign._id) : '';
    return { ok: true, templateId: templateId, campaignId: campaignId };
  }

  function variableDefinedInEditorState(state, variableName) {
    const name = String(variableName || '').trim();
    if (!name) return false;
    const configs = state && state.core && state.core.template && state.core.template.variableConfigurations;
    if (Array.isArray(configs)) {
      return configs.some(function (entry) {
        return entry && String(entry.id || '') === name;
      });
    }
    return false;
  }

  function readVariableDefaultValue(state, variableName) {
    const name = String(variableName || '');
    const configs = state && state.core && state.core.template && state.core.template.variableConfigurations;
    if (!Array.isArray(configs)) return '';
    const entry = configs.find(function (cfg) {
      return cfg && String(cfg.id || '') === name;
    });
    if (!entry) return '';
    const def = entry.default_value != null ? entry.default_value : entry.defaultValue;
    return def == null ? '' : String(def);
  }

  function readVariableValueFromContent(state, variables, variableName) {
    const name = String(variableName || '');
    const defaultValue = readVariableDefaultValue(state, name);
    if (!variables || typeof variables !== 'object') return defaultValue;
    if (!Object.prototype.hasOwnProperty.call(variables, name)) return defaultValue;
    const raw = variables[name];
    if (raw == null) return defaultValue;
    const stored = String(raw);
    if (stored === '') return defaultValue;
    return stored;
  }

  function variableStoredValueEqualsDefault(state, variables, variableName) {
    const name = String(variableName || '');
    if (!variables || !Object.prototype.hasOwnProperty.call(variables, name)) return true;
    const raw = variables[name];
    if (raw == null || String(raw) === '') return true;
    return String(raw) === readVariableDefaultValue(state, name);
  }

  function getVariableConfiguration(state, variableName) {
    const name = String(variableName || '');
    const configs = state && state.core && state.core.template && state.core.template.variableConfigurations;
    if (!Array.isArray(configs)) return null;
    return (
      configs.find(function (cfg) {
        return cfg && String(cfg.id || '') === name;
      }) || null
    );
  }

  function cssEscapeIdentifier(value) {
    const raw = String(value || '');
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(raw);
    return raw.replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  }

  function readVariableSelectLabelFromDom(variableName) {
    const inputId = 'variables-editor-input-' + String(variableName || '').trim();
    const escapedId = cssEscapeIdentifier(inputId);
    const panels = document.querySelectorAll('cb-campaign-variables');
    for (let i = 0; i < panels.length; i++) {
      const root = panels[i].shadowRoot || panels[i];
      if (!root || typeof root.querySelector !== 'function') continue;

      const nativeSelect =
        root.querySelector('select#' + escapedId) || root.querySelector('select[id="' + inputId + '"]');
      if (nativeSelect && nativeSelect.options && nativeSelect.selectedIndex >= 0) {
        const label = nativeSelect.options[nativeSelect.selectedIndex].textContent;
        if (label && String(label).trim()) return String(label).trim();
      }

      const eSelect =
        root.querySelector('e-select#' + escapedId) ||
        root.querySelector('#' + escapedId + ' e-select') ||
        root.querySelector('[id="' + inputId + '"] e-select');
      if (eSelect && eSelect.querySelectorAll) {
        const options = eSelect.querySelectorAll('e-select-option');
        for (let j = 0; j < options.length; j++) {
          const opt = options[j];
          const isSelected =
            opt.hasAttribute('selected') ||
            opt.getAttribute('selected') === 'true' ||
            opt.getAttribute('selected') === '';
          if (!isSelected) continue;
          const text = (opt.textContent || '').trim();
          if (text) return text;
        }
      }
    }
    return '';
  }

  function resolveSelectOptionLabel(config, storedValue) {
    if (!config || config.type !== 'select') return null;
    const options = config.type_config && config.type_config.options;
    if (!Array.isArray(options)) return null;
    const raw = storedValue == null ? '' : String(storedValue);
    const match = options.find(function (opt) {
      return String(opt && opt.value != null ? opt.value : '') === raw;
    });
    if (!match) return null;
    if (match.name != null && String(match.name) !== '') return String(match.name);
    if (match.label != null && String(match.label) !== '') return String(match.label);
    return raw;
  }

  function formatVariableValueForDisplay(state, variableName, storedValue, localeKey) {
    const config = getVariableConfiguration(state, variableName);
    if (!config || config.type !== 'select') return storedValue;

    const locale = state && state.core && state.core.selectedLocale;
    if (localeKey && locale && String(localeKey) === String(locale)) {
      const domLabel = readVariableSelectLabelFromDom(variableName);
      if (domLabel) return domLabel;
    }

    const label = resolveSelectOptionLabel(config, storedValue);
    return label != null ? label : storedValue;
  }

  function copyCampaignVariableFromStore(variableName, allLanguages, options) {
    const name = String(variableName || '').trim();
    if (!name) return { ok: false, error: 'Choose a variable to copy.' };

    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const core = state && state.core;
    const campaign = core && core.campaign;
    const locale = core && core.selectedLocale;
    if (!campaign || !campaign.contents || typeof campaign.contents !== 'object') {
      return { ok: false, error: 'The editor does not have an email loaded yet.' };
    }
    if (!variableDefinedInEditorState(state, name)) {
      return { ok: false, error: 'This email doesn\'t have that variable.' };
    }

    const templateId = campaign.template != null ? String(campaign.template) : '';
    if (!templateId) return { ok: false, error: 'This email does not have a template id.' };

    const forCompare = !!(options && options.forCompare);
    const byLocale = {};
    let compareMeta = null;
    const config = getVariableConfiguration(state, name);
    if (forCompare) compareMeta = {};

    function fillCopyLocale(locKey, content) {
      const variables = content && content.variables;
      let value = readVariableValueFromContent(state, variables, name);
      if (forCompare) {
        if (compareMeta) {
          compareMeta[locKey] = {
            equalsDefault: variableStoredValueEqualsDefault(state, variables, name),
            isColor: !!(config && config.type === 'color'),
          };
        }
        value = formatVariableValueForDisplay(state, name, value, locKey);
      }
      byLocale[locKey] = value;
    }

    if (allLanguages) {
      Object.keys(campaign.contents).forEach(function (locKey) {
        fillCopyLocale(locKey, campaign.contents[locKey]);
      });
    } else {
      if (!locale || !campaign.contents[locale]) {
        return { ok: false, error: 'The active language is not available yet.' };
      }
      fillCopyLocale(String(locale), campaign.contents[locale]);
    }

    const variableType = config && config.type != null ? String(config.type) : 'string';

    return {
      ok: true,
      templateId: templateId,
      variableName: name,
      variableType: variableType,
      scope: 'campaign',
      byLocale: byLocale,
      compareMeta: forCompare ? compareMeta : undefined,
    };
  }

  function readCampaignVariableMeta(variableName) {
    const name = String(variableName || '').trim();
    if (!name) return { ok: false, error: 'Choose a variable.' };

    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    if (!variableDefinedInEditorState(state, name)) {
      return { ok: false, error: 'This email doesn\'t have that variable.', defined: false };
    }
    const config = getVariableConfiguration(state, name);
    const variableType = config && config.type != null ? String(config.type) : 'string';
    return { ok: true, variableName: name, variableType: variableType, defined: true };
  }

  function snapshotVariableAllLocales(state, variableName) {
    const name = String(variableName || '').trim();
    const campaign = state && state.core && state.core.campaign;
    const byLocale = {};
    if (!campaign || !campaign.contents || typeof campaign.contents !== 'object') return byLocale;
    Object.keys(campaign.contents).forEach(function (locKey) {
      const variables = campaign.contents[locKey] && campaign.contents[locKey].variables;
      if (!variables || !Object.prototype.hasOwnProperty.call(variables, name)) {
        byLocale[locKey] = { unset: true, value: '' };
        return;
      }
      const raw = variables[name];
      byLocale[locKey] = { unset: false, value: raw == null ? '' : String(raw) };
    });
    return byLocale;
  }

  function buildVariableUndoRecord(state, variableName, action) {
    const campaign = state && state.core && state.core.campaign;
    if (!campaign) return null;
    const name = String(variableName || '').trim();
    if (!name) return null;
    const templateId = campaign.template != null ? String(campaign.template) : '';
    const campaignId = campaign._id != null ? String(campaign._id) : '';
    if (!templateId || !campaignId) return null;
    return {
      gemVariableUndo: 1,
      campaignId: campaignId,
      templateId: templateId,
      variableName: name,
      byLocale: snapshotVariableAllLocales(state, name),
      action: action === 'apply-all' ? 'apply-all' : 'paste',
      savedAt: Date.now(),
    };
  }

  function restoreVariableEntryInLocale(variables, variableName, entry) {
    const name = String(variableName || '').trim();
    if (!name || !variables || typeof variables !== 'object') return;
    const item = entry && typeof entry === 'object' ? entry : { unset: false, value: String(entry == null ? '' : entry) };
    if (item.unset) {
      if (Object.prototype.hasOwnProperty.call(variables, name)) delete variables[name];
      return;
    }
    variables[name] = item.value == null ? '' : String(item.value);
  }

  function restoreVariableByLocaleMap(campaign, variableName, byLocale) {
    const name = String(variableName || '').trim();
    const map = byLocale && typeof byLocale === 'object' ? byLocale : {};
    Object.keys(map).forEach(function (locKey) {
      if (!campaign.contents || !campaign.contents[locKey]) return;
      if (!campaign.contents[locKey].variables || typeof campaign.contents[locKey].variables !== 'object') {
        campaign.contents[locKey].variables = {};
      }
      restoreVariableEntryInLocale(campaign.contents[locKey].variables, name, map[locKey]);
    });
  }

  function inferVariableCopyMode(parsed) {
    if (!parsed || typeof parsed !== 'object') return 'single';
    if (parsed.copyMode === 'all' || parsed.copyMode === 'single') return parsed.copyMode;
    const n = Object.keys(parsed.byLocale || {}).length;
    return n > 1 ? 'all' : 'single';
  }

  function resolvePasteByLocaleMap(state, parsed) {
    const byLocale = parsed && parsed.byLocale && typeof parsed.byLocale === 'object' ? parsed.byLocale : null;
    if (!byLocale) return { ok: false, error: 'Copied variable data is incomplete.' };

    if (inferVariableCopyMode(parsed) === 'all') {
      return { ok: true, byLocale: byLocale };
    }

    const core = state && state.core;
    const locale = core && core.selectedLocale;
    const campaign = core && core.campaign;
    if (!locale || !campaign || !campaign.contents || !campaign.contents[locale]) {
      return { ok: false, error: 'The active language is not available yet.' };
    }

    const keys = Object.keys(byLocale);
    if (!keys.length) return { ok: false, error: 'Copied variable data is incomplete.' };
    const value = byLocale[keys[0]];
    const targetKey = String(locale);
    return {
      ok: true,
      byLocale: (function () {
        const next = {};
        next[targetKey] = value == null ? '' : String(value);
        return next;
      })(),
    };
  }

  function applyVariableStringValuesToCampaign(state, variableName, byLocale) {
    const name = String(variableName || '').trim();
    const map = byLocale && typeof byLocale === 'object' ? byLocale : null;
    if (!name || !map) return { ok: false, error: 'Copied variable data is incomplete.' };

    const payload = payloadFromEditorState(state);
    if (!payload || !payload.campaign) return { ok: false, error: 'The editor does not have an email loaded yet.' };

    let campaign = null;
    try {
      campaign = JSON.parse(JSON.stringify(payload.campaign));
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Could not copy the current email.' };
    }

    let applied = 0;
    Object.keys(map).forEach(function (locKey) {
      if (!campaign.contents || !campaign.contents[locKey]) return;
      if (!campaign.contents[locKey].variables || typeof campaign.contents[locKey].variables !== 'object') {
        campaign.contents[locKey].variables = {};
      }
      const nextValue = map[locKey] == null ? '' : String(map[locKey]);
      campaign.contents[locKey].variables[name] = nextValue;
      applied += 1;
    });

    if (!applied) return { ok: false, error: 'This email doesn\'t have that variable.' };

    const loaded = commitLoadedCampaign(campaign);
    if (!loaded.ok) return loaded;

    try {
      const locale = state && state.core && state.core.selectedLocale;
      notifyCampaignBlocksChanged(locale);
    } catch (_) {}

    return { ok: true, applied: applied, variableName: name };
  }

  function undoCampaignVariablePaste(bodyText) {
    const body = String(bodyText || '').trim();
    if (!body) return { ok: false, error: 'There is nothing to undo.' };

    let parsed = null;
    try {
      parsed = JSON.parse(body);
    } catch (_) {
      return { ok: false, error: 'Undo data is not valid JSON.' };
    }
    if (!parsed || parsed.gemVariableUndo !== 1) {
      return { ok: false, error: 'There is nothing to undo.' };
    }

    const variableName = String(parsed.variableName || '').trim();
    const byLocale = parsed.byLocale && typeof parsed.byLocale === 'object' ? parsed.byLocale : null;
    if (!variableName || !byLocale) {
      return { ok: false, error: 'Undo data is incomplete.' };
    }

    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    if (!variableDefinedInEditorState(state, variableName)) {
      return { ok: false, error: 'This email doesn\'t have that variable.' };
    }

    const liveTemplateId = state && state.core && state.core.campaign && state.core.campaign.template != null
      ? String(state.core.campaign.template)
      : '';
    const sourceTemplateId = parsed.templateId != null ? String(parsed.templateId) : '';
    if (!sourceTemplateId || !liveTemplateId || sourceTemplateId !== liveTemplateId) {
      return { ok: false, error: 'This undo belongs to a different email template.' };
    }

    const liveCampaignId =
      state && state.core && state.core.campaign && state.core.campaign._id != null
        ? String(state.core.campaign._id)
        : '';
    const sourceCampaignId = parsed.campaignId != null ? String(parsed.campaignId) : '';
    if (!sourceCampaignId || !liveCampaignId || sourceCampaignId !== liveCampaignId) {
      return { ok: false, error: 'This undo belongs to a different campaign.' };
    }

    const payload = payloadFromEditorState(state);
    if (!payload || !payload.campaign) return { ok: false, error: 'The editor does not have an email loaded yet.' };

    let campaign = null;
    try {
      campaign = JSON.parse(JSON.stringify(payload.campaign));
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'Could not copy the current email.' };
    }

    restoreVariableByLocaleMap(campaign, variableName, byLocale);

    const loaded = commitLoadedCampaign(campaign);
    if (!loaded.ok) return loaded;

    try {
      const locale = state && state.core && state.core.selectedLocale;
      notifyCampaignBlocksChanged(locale);
    } catch (_) {}

    return { ok: true, variableName: variableName };
  }

  function pasteCampaignVariablePayload(bodyText) {
    const body = String(bodyText || '').trim();
    if (!body) return { ok: false, error: 'Copy a variable value first.' };

    let parsed = null;
    try {
      parsed = JSON.parse(body);
    } catch (_) {
      return { ok: false, error: 'Copied variable data is not valid JSON.' };
    }
    if (!parsed || parsed.gemVariableCopy !== 1 || parsed.scope !== 'campaign') {
      return { ok: false, error: 'Copy a variable from Style Settings first.' };
    }

    const variableName = String(parsed.variableName || '').trim();
    if (!variableName || !parsed.byLocale) {
      return { ok: false, error: 'Copied variable data is incomplete.' };
    }

    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    if (!variableDefinedInEditorState(state, variableName)) {
      return { ok: false, error: 'This email doesn\'t have that variable.' };
    }

    const liveTemplateId = state && state.core && state.core.campaign && state.core.campaign.template != null
      ? String(state.core.campaign.template)
      : '';
    const sourceTemplateId = parsed.templateId != null ? String(parsed.templateId) : '';
    if (!sourceTemplateId || !liveTemplateId || sourceTemplateId !== liveTemplateId) {
      return { ok: false, error: 'This variable was copied from an email with a different template.' };
    }

    const resolved = resolvePasteByLocaleMap(state, parsed);
    if (!resolved.ok) return resolved;
    const byLocale = resolved.byLocale;

    const undoRecord = buildVariableUndoRecord(state, variableName, 'paste');
    const applied = applyVariableStringValuesToCampaign(state, variableName, byLocale);
    if (!applied.ok) return applied;

    return {
      ok: true,
      applied: applied.applied,
      variableName: variableName,
      undoRecord: undoRecord,
    };
  }

  function duplicateCampaignVariableToAllLanguages(variableName) {
    const single = copyCampaignVariableFromStore(variableName, false);
    if (!single.ok) return single;

    const editor = editorApi();
    if (!editor) {
      return { ok: false, error: 'The email editor is not ready. Wait for the campaign to finish loading.' };
    }
    const state = readStoreState(editor.store);
    const campaign = state && state.core && state.core.campaign;
    if (!campaign || !campaign.contents || typeof campaign.contents !== 'object') {
      return { ok: false, error: 'The editor does not have an email loaded yet.' };
    }

    const currentKeys = Object.keys(single.byLocale || {});
    if (!currentKeys.length) {
      return { ok: false, error: 'The active language is not available yet.' };
    }
    const value = single.byLocale[currentKeys[0]];

    const byLocale = {};
    Object.keys(campaign.contents).forEach(function (locKey) {
      byLocale[locKey] = value;
    });

    const undoRecord = buildVariableUndoRecord(state, single.variableName, 'apply-all');
    const applied = applyVariableStringValuesToCampaign(state, single.variableName, byLocale);
    if (!applied.ok) return applied;

    return {
      ok: true,
      applied: applied.applied,
      variableName: single.variableName,
      undoRecord: undoRecord,
    };
  }

  function undoDraftFillLoad() {
    if (!draftFillUndoBody) {
      return { ok: false, error: 'There is no load to undo.', canUndo: false };
    }

    const current = readLiveDraftPayload();
    if (!current.ok) return Object.assign({ canUndo: true }, current);
    if (draftFillUndoCampaignId && current.campaignId && draftFillUndoCampaignId !== current.campaignId) {
      clearDraftFillUndo();
      return { ok: false, error: 'The editor is showing a different campaign.', canUndo: false };
    }

    let campaign = null;
    try {
      campaign = campaignFromDraftPayload(JSON.parse(draftFillUndoBody));
    } catch (_) {
      campaign = null;
    }
    if (!campaign) {
      return { ok: false, error: 'The previous email could not be restored.', canUndo: true };
    }

    const restored = dispatchCampaign(campaign);
    if (!restored.ok) return Object.assign({ canUndo: true }, restored);

    clearDraftFillUndo();
    try {
      const editor = editorApi();
      const state = editor && readStoreState(editor.store);
      const locale = state && state.core && state.core.selectedLocale;
      notifyCampaignBlocksChanged(locale);
    } catch (_) {}
    return { ok: true, canUndo: false };
  }

  window.addEventListener('message', function onDraftFillLoadRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== DRAFT_FILL_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = loadPastedDraftPayload(data.body);
    } catch (err) {
      result = {
        ok: false,
        canUndo: !!draftFillUndoBody,
        error: err && err.message ? err.message : 'Could not load the email.',
      };
    }
    postDraftFillResponse(requestId, result || { ok: false, error: 'Could not load the email.', canUndo: !!draftFillUndoBody });
  });

  window.addEventListener('message', function onDraftFillUndoRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== DRAFT_UNDO_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = undoDraftFillLoad();
    } catch (err) {
      result = {
        ok: false,
        canUndo: !!draftFillUndoBody,
        error: err && err.message ? err.message : 'Could not restore the previous email.',
      };
    }
    try {
      window.postMessage(Object.assign({ source: DRAFT_UNDO_RESPONSE, requestId: requestId }, result || { ok: false, canUndo: !!draftFillUndoBody, error: 'Could not restore the previous email.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onDraftFillUndoStateRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== DRAFT_UNDO_STATE_REQUEST || !data.requestId) return;
    try {
      window.postMessage({
        source: DRAFT_UNDO_STATE_RESPONSE,
        requestId: String(data.requestId),
        canUndo: !!draftFillUndoBody,
      }, '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onCampaignTemplateRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== TEMPLATE_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = readCurrentTemplateId();
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not read the template.' };
    }
    try {
      window.postMessage(Object.assign({ source: TEMPLATE_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not read the template.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onBlockCopyRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== BLOCK_COPY_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = copyBlocksFromEditor(data.blockIds);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not copy the blocks.' };
    }
    try {
      window.postMessage(Object.assign({ source: BLOCK_COPY_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not copy the blocks.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onCampaignVariableCopyRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== VARIABLE_COPY_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = copyCampaignVariableFromStore(data.variableName, !!data.allLanguages, {
        forCompare: !!data.forCompare,
      });
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not copy the variable.' };
    }
    try {
      window.postMessage(Object.assign({ source: VARIABLE_COPY_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not copy the variable.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onCampaignVariableDuplicateRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== VARIABLE_DUPLICATE_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = duplicateCampaignVariableToAllLanguages(data.variableName);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not duplicate the variable.' };
    }
    try {
      window.postMessage(Object.assign({ source: VARIABLE_DUPLICATE_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not duplicate the variable.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onCampaignVariableMetaRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== VARIABLE_META_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = readCampaignVariableMeta(data.variableName);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not read the variable.' };
    }
    try {
      window.postMessage(
        Object.assign({ source: VARIABLE_META_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not read the variable.' }),
        '*'
      );
    } catch (_) {}
  });

  window.addEventListener('message', function onCampaignVariablePasteRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== VARIABLE_PASTE_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = pasteCampaignVariablePayload(data.body);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not paste the variable.' };
    }
    try {
      window.postMessage(Object.assign({ source: VARIABLE_PASTE_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not paste the variable.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onCampaignVariableUndoRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== VARIABLE_UNDO_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = undoCampaignVariablePaste(data.body);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not undo the variable change.' };
    }
    try {
      window.postMessage(Object.assign({ source: VARIABLE_UNDO_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not undo the variable change.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onBlockPasteRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== BLOCK_PASTE_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = pasteCopiedBlocks(data.body, {
        anchorId: data.anchorId,
        placement: data.placement,
      });
    } catch (err) {
      result = {
        ok: false,
        canUndo: !!draftFillUndoBody,
        error: err && err.message ? err.message : 'Could not add the blocks.',
      };
    }
    try {
      window.postMessage(Object.assign({ source: BLOCK_PASTE_RESPONSE, requestId: requestId }, result || { ok: false, canUndo: !!draftFillUndoBody, error: 'Could not add the blocks.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onFindReplaceRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== FIND_REPLACE_REQUEST || !data.requestId) return;
    let result;
    try {
      result = data.action === 'apply'
        ? applyFindReplaceChanges(data.changes, data.options)
        : readFindReplaceSource(data.locales);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : 'Could not reach the email.' };
    }
    window.postMessage(Object.assign({}, result, {
      source: FIND_REPLACE_RESPONSE,
      requestId: String(data.requestId),
    }), '*');
  });

  window.addEventListener('message', function onLiveBlocksRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== LIVE_BLOCKS_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = readLiveSlimBlocks(data.locale);
    } catch (err) {
      result = {
        ok: false,
        error: err && err.message ? err.message : 'Could not read blocks from the editor.',
      };
    }
    try {
      window.postMessage(Object.assign({
        source: LIVE_BLOCKS_RESPONSE,
        requestId: requestId,
      }, result || { ok: false, error: 'Could not read blocks from the editor.' }), '*');
    } catch (_) {}
  });

  window.addEventListener('message', function onDraftSkeletonRequest(event) {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== SKELETON_REQUEST || !data.requestId) return;
    const requestId = String(data.requestId);
    let result;
    try {
      result = readLiveDraftPayload();
    } catch (err) {
      result = {
        ok: false,
        error: err && err.message ? err.message : 'Could not read the email.',
      };
    }
    try {
      window.postMessage(Object.assign({ source: SKELETON_RESPONSE, requestId: requestId }, result || { ok: false, error: 'Could not read the email.' }), '*');
    } catch (_) {}
  });

  try {
    window.__gemCommitImageAltsInLiveEditor = commitImageAltsInLiveEditor;
  } catch (_) {}

  console.log('[Gem][DraftData] Fetch + XHR interceptor installed.');
})();
