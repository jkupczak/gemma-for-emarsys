// find-replace-backpack.js
// Matching for Gemma Find and Replace against the live campaign data (the "backpack")
// instead of the preview. campaign-draft-data.js does the actual store reads and writes.
(function () {
  'use strict';

  const REQUEST = 'gem-find-replace-request';
  const RESPONSE = 'gem-find-replace-response';
  const REQUEST_TIMEOUT_MS = 15000;
  // Marker form of a token: {# pers-token:1 … #}code{# pers-token:1 #}. The subject line stores
  // every token this way, and body text stores personalization tokens this way.
  // A marker without its closing half is matched on its own.
  const MARKER_TOKEN_RE =
    /\{#\s*(pers-token|cond-token):\d+\s+[^#]+?\s*#\}[\s\S]*?\{#\s*\1:\d+\s*#\}|\{#\s*(?:pers|cond)-token:\d+[^#]*#\}/g;
  const MARKER_ATTR = 'data-gem-marker-token';

  const dom = () => window.gemFindReplaceDom;

  function request(action, payload) {
    return new Promise((resolve) => {
      const requestId = `gem-fr-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const finish = (result) => {
        window.removeEventListener('message', onMessage);
        clearTimeout(timer);
        resolve(result);
      };
      const onMessage = (event) => {
        const data = event.data;
        if (event.source !== window || !data) return;
        if (data.source === RESPONSE && data.requestId === requestId) finish(data);
      };
      const timer = setTimeout(
        () => finish({ ok: false, error: 'Reading the email timed out.' }),
        REQUEST_TIMEOUT_MS
      );
      window.addEventListener('message', onMessage);
      window.postMessage({ ...payload, source: REQUEST, requestId, action }, '*');
    });
  }

  /** Languages in the email and which one is open; no content. */
  function readLanguages() {
    return request('read', { locales: [] });
  }

  async function readSource(locales) {
    // Text still being typed only reaches the campaign data once its editor loses focus.
    if (typeof flushActiveBlockEditors === 'function') await flushActiveBlockEditors();
    return request('read', { locales });
  }

  function applyChanges(changes, options) {
    return request('apply', { changes, options });
  }

  /** Drop switched-off <e-optional> sections. String-based: parsing hoists table rows out of them. */
  function stripDisabledOptionals(html, optionals) {
    const isOff = (tag) => {
      const name = (/\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag) || []).slice(1).find((v) => v != null);
      const entry = name != null && optionals ? optionals[name.trim()] || optionals[name] : null;
      return !!entry && entry.enabled === false;
    };
    const tagRe = /<e-optional\b[^>]*>|<\/e-optional\s*>/gi;
    const open = [];
    let out = '';
    let keptUpTo = 0;
    let offDepth = 0;
    let match;
    while ((match = tagRe.exec(html)) !== null) {
      if (match[0][1] !== '/') {
        const off = isOff(match[0]);
        open.push(off);
        if (off) {
          if (!offDepth) out += html.slice(keptUpTo, match.index);
          offDepth += 1;
        }
      } else if (open.pop()) {
        offDepth -= 1;
        if (!offDepth) keptUpTo = tagRe.lastIndex;
      }
    }
    return offDepth ? out : out + html.slice(keptUpTo);
  }

  function parseHtml(html) {
    // <template> content is inert (no image requests) and keeps table fragments intact.
    const template = document.createElement('template');
    template.innerHTML = String(html ?? '');
    return template;
  }

  /** Visible editable fields of a block, or null when its HTML is unknown. */
  function visibleFields(block, templates) {
    const links = window.gemCampaignLinksData;
    if (!links) throw new Error('Could not read the email blocks. Reload the page and try again.');
    const html = links.resolveBlockHtml(block, templates);
    if (!html) return null;
    const visible = stripDisabledOptionals(html, links.resolveBlockOptionals(block, templates));
    const fields = new Map();
    parseHtml(visible).content.querySelectorAll('[e-editable]').forEach((el) => {
      const name = el.getAttribute('e-editable');
      if (!name || fields.has(name)) return;
      const isImage = el.tagName === 'IMG';
      // Links and wrappers around other fields have no text of their own.
      const hasOwnText = !isImage && el.tagName !== 'A' && !el.querySelector('[e-editable]');
      fields.set(name, {
        isImage,
        defaultText: hasOwnText ? el.innerHTML : null,
        defaultAlt: isImage ? el.getAttribute('alt') || '' : null,
      });
    });
    return fields;
  }

  /** Parse body text with marker tokens wrapped in token elements, so text searches skip them. */
  function parseBody(html) {
    const template = parseHtml(html);
    const doc = template.content.ownerDocument;
    const walker = doc.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    textNodes.forEach((node) => {
      if (!node.nodeValue.includes('-token:') || node.parentElement?.closest('[e-token]')) return;
      const parts = splitTokens(node.nodeValue);
      if (parts.length < 2) return;
      node.replaceWith(...parts.filter((part) => part.text).map((part) => {
        if (!part.token) return doc.createTextNode(part.text);
        const span = doc.createElement('span');
        span.setAttribute('e-token', 'marker');
        span.setAttribute(MARKER_ATTR, '');
        span.textContent = part.text;
        return span;
      }));
    });
    return template;
  }

  function serializeBody(template) {
    template.content.querySelectorAll(`[${MARKER_ATTR}]`).forEach((span) => {
      span.replaceWith(span.textContent);
    });
    return template.innerHTML;
  }

  function parseMarkerToken(text) {
    return window.gemParsePersTokensInHtml(text)[0] || null;
  }

  function describeMarkerToken(text) {
    const token = parseMarkerToken(text);
    if (!token) return null;
    const meta = token.meta || {};
    const isGemma = meta.type === 'cust_esl' || meta.token?.type === 'cust_esl';
    const code = (isGemma ? meta.token?.content?.script : null) ?? token.preview;
    return { name: String(meta.tokenName || meta.token?.name || code).trim(), code: String(code) };
  }

  function describeTokenElement(el) {
    if (el.hasAttribute(MARKER_ATTR)) return describeMarkerToken(el.textContent);
    const content = window.gemDecodeTokenContentAttribute(el.getAttribute('token-content')) || {};
    if (el.getAttribute('e-token') === 'personalization') {
      const marked = content.a != null ? describeMarkerToken(String(content.a)) : null;
      if (marked) return marked;
    }
    const code = content.script ?? content.template ?? content.a;
    return code == null ? null : { name: el.textContent.trim() || String(code), code: String(code) };
  }

  /** Text as it reads on screen: a token counts as its name, whichever way it is stored. */
  function plainText(html) {
    const template = parseBody(html);
    template.content.querySelectorAll(`[${MARKER_ATTR}]`).forEach((span) => {
      span.textContent = describeMarkerToken(span.textContent)?.name ?? span.textContent;
    });
    return String(template.content.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /** Preview HTML shows personalization tokens as elements; the store keeps them as markers. */
  function toStoredBody(html) {
    const template = parseHtml(html);
    template.content.querySelectorAll('span[e-token="personalization"]').forEach((span) => {
      const content = window.gemDecodeTokenContentAttribute(span.getAttribute('token-content'));
      if (content?.a != null && parseMarkerToken(String(content.a))) span.replaceWith(String(content.a));
    });
    return template.innerHTML;
  }

  /**
   * Magic Fill and keyword swap can leave newer text on screen than in the store.
   * Use it when it is what the user sees; otherwise the stored text is right.
   */
  function currentBodyText(stored, override, block, field, isOpenLanguage) {
    if (override == null || plainText(override) === plainText(stored)) return stored;
    if (!isOpenLanguage) return toStoredBody(override);
    const doc = dom().getPreviewDocument();
    const el = doc && doc.querySelector(
      `[e-block-id="${CSS.escape(block._id)}"] [e-editable="${CSS.escape(field)}"]`
    );
    return el && plainText(el.innerHTML) === plainText(override) ? toStoredBody(override) : stored;
  }

  function collectTargets(source, locale, scopes) {
    const language = source.languages[locale];
    const targets = [];
    if (!language) return targets;

    if (scopes.subject) {
      targets.push({ scope: 'subject', kind: 'subject', context: 'Subject line', stored: language.subject, before: language.subject });
    }
    if (scopes.preview) {
      targets.push({ scope: 'preview', kind: 'preheader', context: 'Preview text', stored: language.preheader, before: language.preheader });
    }
    if (!scopes.body && !scopes.alt) return targets.map((target) => ({ ...target, locale }));

    const templates = new Map(source.templates.map((template) => [template._id, template]));
    language.blocks.forEach((block) => {
      const fields = visibleFields(block, templates);
      const template = templates.get(String(block.template));
      const context = `Block ${block.index + 1}${template && template.name ? `: ${template.name}` : ''}`;
      const names = fields ? Array.from(fields.keys()) : Object.keys(block.content);

      names.forEach((field) => {
        const info = fields ? fields.get(field) : null;
        const content = block.content[field] || {};
        const place = { blockId: block._id, blockIndex: block.index, field };

        const alt = content.alt ?? (info ? info.defaultAlt : null);
        if (scopes.alt && alt != null && (!info || info.isImage)) {
          targets.push({
            ...place, scope: 'alt', kind: 'alt', context: `${context} (image)`,
            stored: content.alt ?? null, before: alt,
          });
        }

        const text = content.value ?? (info ? info.defaultText : null);
        if (scopes.body && text != null && !(info && info.isImage)) {
          targets.push({
            ...place, scope: 'body', kind: 'text', context,
            stored: content.value ?? null,
            before: currentBodyText(text, block.overrides[field], block, field, locale === source.selectedLocale),
          });
        }
      });
    });
    return targets.map((target) => ({ ...target, locale }));
  }

  /** Split a plain field into searchable text and tokens, which are never searched. */
  function splitTokens(text) {
    const parts = [];
    let last = 0;
    text.replace(MARKER_TOKEN_RE, (token, _type, offset) => {
      parts.push({ text: text.slice(last, offset) }, { text: token, token: true });
      last = offset + token.length;
      return token;
    });
    parts.push({ text: text.slice(last) });
    return parts;
  }

  function findInTarget(target, matcher) {
    const utils = dom();
    const texts = target.kind === 'text'
      ? window.gemTextIndex.collectTextRuns(parseBody(target.before).content, { tokens: 'skip' }).map((run) => run.text)
      : splitTokens(target.before).filter((part) => !part.token).map((part) => part.text);
    let count = 0;
    const locations = [];
    texts.forEach((text) => {
      const found = utils.countMatchesInString(text, matcher);
      if (!found) return;
      count += found;
      locations.push(...utils.findMatchesInString(text, matcher, { context: target.context }));
    });
    return { count, locations };
  }

  function replaceInTarget(target, matcher, replacement) {
    const utils = dom();
    if (target.kind === 'text') {
      const template = parseBody(target.before);
      const result = utils.applyTextReplacementsInEditableRoot(
        template.content, matcher, replacement, target.context
      );
      return { ...result, after: serializeBody(template) };
    }
    let count = 0;
    const changes = [];
    const after = splitTokens(target.before).map((part) => {
      if (part.token) return part.text;
      const result = utils.replaceInString(part.text, matcher, replacement);
      count += result.count;
      result.changes.forEach((change) => changes.push({ ...change, context: target.context }));
      return result.text;
    }).join('');
    return { count, changes, after };
  }

  // ---- Tokens ----

  const tokenKey = ({ name, code }) => JSON.stringify([name, code]);
  const looksLikeCode = (text) => /\{\{|\{%/.test(text);

  /**
   * Visit each token in a field. `visit` gets { key, name, code } and may return a
   * replacement from resolveReplacement(). Returns the resulting field value.
   */
  function mapTokens(target, altCode, visit) {
    const see = (token) => (token ? visit({ ...token, key: tokenKey(token) }) : null);

    if (target.kind === 'text') {
      const template = parseBody(target.before);
      template.content.querySelectorAll('[e-token]').forEach((el) => {
        if (el.parentElement?.closest('[e-token]')) return;
        for (let up = el; up; up = up.parentElement) {
          if (window.gemTextIndex.isPermanentlyHidden(up)) return;
        }
        const replacement = see(describeTokenElement(el));
        if (replacement) el.replaceWith(replacement.toNode(el.ownerDocument));
      });
      return serializeBody(template);
    }

    return splitTokens(target.before).map((part) => {
      if (part.token) return see(describeMarkerToken(part.text))?.text ?? part.text;
      // ALT text has no token markers: an inserted token is just its code.
      if (target.kind !== 'alt' || !altCode) return part.text;
      return part.text.replace(altCode.regex, (code) => (
        see({ name: altCode.names.get(code) || code, code })?.text ?? code
      ));
    }).join('');
  }

  /** Code to recognise in ALT text, named after the email's own tokens and the saved snippets. */
  function buildAltCode(source, snippets) {
    const names = new Map();
    Object.keys(source.languages).forEach((locale) => {
      collectTargets(source, locale, { subject: true, body: true }).forEach((target) => {
        mapTokens(target, null, ({ name, code }) => {
          if (looksLikeCode(code) && !names.has(code)) names.set(code, name);
        });
      });
    });
    snippets.forEach((snippet) => {
      ['alt', null].forEach((location) => {
        const code = String(window.gemSnippetVariants.contentFor(snippet, location) || '');
        if (looksLikeCode(code) && !names.has(code)) names.set(code, String(snippet.name || code).trim());
      });
    });
    const known = Array.from(names.keys())
      .sort((a, b) => b.length - a.length)
      .map((code) => code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return { names, regex: new RegExp([...known, '\\{\\{[\\s\\S]*?\\}\\}'].join('|'), 'g') };
  }

  /** Every token used in the given languages: [{ key, name, code, counts, total }]. */
  function listTokens(source, { locales, scopes, snippets }) {
    const altCode = buildAltCode(source, snippets);
    const found = new Map();
    locales.filter((locale) => source.languages[locale]).forEach((locale) => {
      collectTargets(source, locale, scopes).forEach((target) => {
        mapTokens(target, altCode, ({ key, name, code }) => {
          const item = found.get(key) || { key, name, code, counts: {}, total: 0 };
          item.counts[target.scope] = (item.counts[target.scope] || 0) + 1;
          item.total += 1;
          found.set(key, item);
        });
      });
    });
    return Array.from(found.values()).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || b.total - a.total
    );
  }

  /**
   * What to write in one area. `spec` is { text }, { snippet } or { persToken }.
   * Throws with a message for the user when the snippet has nothing for that area.
   */
  function resolveReplacement(spec, scope) {
    if (spec.text != null) {
      const text = spec.text;
      return { name: null, code: text, text, toNode: (doc) => doc.createTextNode(text) };
    }

    let persToken = spec.persToken;
    let name = persToken?.name;
    let code = '';
    if (spec.snippet) {
      const slot = window.gemSnippetSource.slotForLocation(spec.snippet, scope);
      name = String(spec.snippet.name || 'ESL snippet').trim();
      code = String(slot.content || '');
      if (slot.contentSource === 'personalization') {
        persToken = window.gemSnippetSource.findPersTokenById(slot.persTokenId);
        if (!persToken) throw new Error(`The personalization token used by "${name}" could not be found.`);
      }
    }

    let marked;
    if (persToken) {
      code = window.gemBuildPersonalizationPreview(persToken) || '';
      marked = code && window.gemBuildPersonalizationCodeMirrorToken(persToken);
    } else {
      marked = code && window.gemBuildGemmaCodeMirrorToken(name, code);
    }
    if (!marked) throw new Error(`"${name}" has no code to insert in ${scope === 'alt' ? 'image ALT text' : `the ${scope}`}.`);

    return {
      name,
      code,
      text: scope === 'alt' ? code : marked,
      toNode: (doc) => (
        persToken ? doc.createTextNode(marked) : window.gemCustEslToken.createSpan(doc, name, code)
      ),
    };
  }

  const describeForReview = ({ name, code }) => {
    if (name == null) return code || '(nothing)';
    return name === code ? code : `[${name}] ${code}`;
  };

  function processTokens(target, { keys, altCode, resolve }) {
    let count = 0;
    const locations = [];
    const changes = [];
    const after = mapTokens(target, altCode, (token) => {
      if (!keys.has(token.key)) return null;
      count += 1;
      if (!resolve) {
        const code = token.name === token.code ? '' : ` ${token.code}`;
        locations.push({ context: target.context, snippet: { before: '', match: token.name, after: code } });
        return null;
      }
      const replacement = resolve(target.scope);
      changes.push({
        context: target.context,
        before: describeForReview(token),
        after: describeForReview(replacement),
      });
      return replacement;
    });
    return resolve ? { count, changes, after } : { count, locations };
  }

  /**
   * Search the given languages, for text (`matcher`) or tokens (`tokens`: { keys, snippets }).
   * With `replacement` (a string, or a token spec), also work out every new value:
   * `edits` is what applyChanges() takes, `changes` is the before/after list to review.
   */
  function buildPlan(source, { locales, scopes, matcher, tokens, replacement, labelFor }) {
    const tokenSearch = tokens && {
      keys: tokens.keys,
      altCode: buildAltCode(source, tokens.snippets),
      resolve: replacement && ((scope) => resolveReplacement(replacement, scope)),
    };
    const search = (target) => {
      if (tokenSearch) return processTokens(target, tokenSearch);
      return replacement === undefined
        ? findInTarget(target, matcher)
        : replaceInTarget(target, matcher, replacement);
    };
    const plan = {
      counts: { subject: 0, preview: 0, body: 0, alt: 0 },
      languageCounts: [],
      locations: [],
      changes: [],
      edits: [],
      total: 0,
    };
    const present = locales.filter((locale) => source.languages[locale]);
    present.forEach((locale) => {
      let languageTotal = 0;
      const withLanguage = (item) => (
        present.length > 1 ? { ...item, context: `${labelFor(locale)} · ${item.context}` } : item
      );
      collectTargets(source, locale, scopes).forEach((target) => {
        const result = search(target);
        if (!result.count) return;
        plan.counts[target.scope] += result.count;
        languageTotal += result.count;
        if (result.locations) plan.locations.push(...result.locations.map(withLanguage));
        if (result.changes) plan.changes.push(...result.changes.map(withLanguage));
        if (result.after !== undefined && result.after !== target.before) {
          const { kind, blockId, blockIndex, field, stored, before } = target;
          plan.edits.push({ locale, kind, blockId, blockIndex, field, stored, before, after: result.after });
        }
      });
      plan.languageCounts.push({ locale, label: labelFor(locale), count: languageTotal });
      plan.total += languageTotal;
    });
    return plan;
  }

  window.gemFindReplaceBackpack = {
    readLanguages,
    readSource,
    applyChanges,
    listTokens,
    buildPlan,
    stripDisabledOptionals,
  };
})();
