// campaign-draft-data.js
// Page-level script that intercepts fetch and XHR responses to the Emarsys
// draft endpoint, extracts campaign block data per language, and relays it
// back to the content script via postMessage for storage.
(function () {
  const DRAFT_URL_PATTERN = /\/api\/multilanguage-campaigns\/[^/]+\/draft/;
  const HANDSHAKE_URL_PATTERN = /\/api\/handshake\/token\/campaigns\/([^/?#]+)/;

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
  const UPDATE_MULTILANGUAGE = '[UPDATER]UPDATE_MULTILANGUAGE';

  let draftFillUndoBody = '';
  let draftFillUndoCampaignId = '';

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

  function rememberDraftAuth(auth) {
    const token = String(auth || '').replace(/^Bearer\s+/i, '').trim();
    if (!token) return;
    window.__gemContentBlocksAuthToken = token;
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
      const selected = selector.querySelector('e-select-option[selected="true"]');
      return selected ? selected.getAttribute('value') : null;
    } catch (_) {
      return null;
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
      const requestBody = await readDraftRequestBody(args);
      if (requestBody) postDraftSaveRequest(url, requestBody);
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
        postDraftSaveRequest(url, readXhrSendBody(args[0]));
      }

      this.addEventListener('load', function () {
        try {
          const data = JSON.parse(this.responseText);
          handleDraftResponse(url, data);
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

    const used = {};
    content.blocks.forEach(function (block) {
      if (block && block._id != null) used[String(block._id)] = true;
    });
    const usedSet = {
      has: function (id) { return !!used[id]; },
      add: function (id) { used[id] = true; },
    };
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

    let at = 0;
    if (options.anchorId) {
      const anchor = String(options.anchorId);
      const index = content.blocks.findIndex(function (block) {
        return block && String(block._id) === anchor;
      });
      if (index < 0) return { ok: false, error: 'That block is not in the current language.' };
      at = options.placement === 'below' ? index + 1 : index;
    }
    content.blocks = content.blocks.slice(0, at).concat(inserted, content.blocks.slice(at));
    const loaded = commitLoadedCampaign(campaign);
    if (!loaded.ok) return loaded;
    return Object.assign({
      count: inserted.length,
      locale: locale || '',
      blockIds: inserted.map(function (block) { return block && block._id != null ? String(block._id) : ''; }).filter(Boolean),
    }, loaded);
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
    return { ok: true, templateId: templateId };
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

  console.log('[Gem][DraftData] Fetch + XHR interceptor installed.');
})();
