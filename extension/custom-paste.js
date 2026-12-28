(function () {
  console.log("[Gem][CustomPaste] TinyMCE 4 dynamic paste patch starting...");

  // Live config updated by custom-paste-loader.js
  let config = Object.assign({
    enabled: true,
    allowBold: true,
    allowItalic: true,
    allowStrikethrough: true,
    allowUnderline: true,
    allowSuperscript: true,
    allowAnchor: true,
    convertMarkdown: true,
    convertTextUrls: true,
  }, (window.GEM_CUSTOM_PASTE_CONFIG || {}));

  // Receive live config updates from the content-script loader (cross-world safe).
  window.addEventListener('gem-custom-paste-config', (e) => {
    try {
      const next = e && e.detail ? e.detail : {};
      config = Object.assign({}, config, next);
      rebuildAllPatches();
    } catch (_) {}
  });

  // Track active patches by editor id
  const activePatches = new Map();
  let domObserver = null;

  function destroyAllPatches() {
    try {
      for (const [, patch] of activePatches.entries()) {
        try { patch && patch.destroy && patch.destroy(); } catch (_) {}
      }
      activePatches.clear();
    } catch (_) {}
  }

  function rebuildAllPatches() {
    // For simplicity/reliability: tear down and re-attach based on current config.
    destroyAllPatches();
    if (!config.enabled) return;
    syncEditors();
  }

  // Expose a small controller for debugging / loader integration
  window.gemCustomPasteController = {
    destroyAllPatches,
    rebuildAllPatches
  };

  // Back-compat / debugging helper (works only in page context)
  window.gemCustomPasteUpdateConfig = function gemCustomPasteUpdateConfig(next) {
    config = Object.assign({}, config, (next || {}));
    rebuildAllPatches();
  };

  function trimClipboardContentEdges(html) {
    // Trim leading/trailing whitespace, invisible characters, and linebreaks
    // BEFORE any other modification/sanitization.
    try {
      let s = String(html ?? '');
      // Remove common invisible edge characters (incl. zero-width, BOM) and whitespace
      const edge = /^[\s\u00A0\u1680\u2000-\u200A\u200B\u200C\u200D\u2028\u2029\u202F\u205F\u3000\uFEFF]+|[\s\u00A0\u1680\u2000-\u200A\u200B\u200C\u200D\u2028\u2029\u202F\u205F\u3000\uFEFF]+$/g;
      s = s.replace(edge, '');
      if (!s) return '';

      // Also trim leading/trailing empty HTML nodes like <br> or <p><br></p>
      const container = document.createElement('div');
      container.innerHTML = s;

      const invisible = /[\s\u00A0\u1680\u2000-\u200A\u200B\u200C\u200D\u2028\u2029\u202F\u205F\u3000\uFEFF]/g;
      const isEffectivelyEmptyText = (t) => !String(t || '').replace(invisible, '');
      const elementIsEmpty = (el) => {
        if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
        // Never treat ESL token spans as empty
        if (el.matches && el.matches('span[e-token]')) return false;
        const txt = el.textContent || '';
        if (!isEffectivelyEmptyText(txt)) return false;
        // If it contains any non-whitespace elements besides BR, keep it
        const meaningful = el.querySelector && el.querySelector('img,svg,video,iframe,object,embed,span[e-token]');
        if (meaningful) return false;
        // If it only contains BRs/whitespace, it's empty
        const els = el.querySelectorAll ? Array.from(el.querySelectorAll('*')) : [];
        const nonBr = els.find((n) => n.tagName && n.tagName.toUpperCase() !== 'BR');
        return !nonBr;
      };

      const isTokenSpan = (el) => !!(el && el.matches && el.matches('span[e-token]'));
      const isWrapperTag = (tag) => tag === 'P' || tag === 'DIV' || tag === 'SPAN';

      // Deep trim: removes edge whitespace/<br> even if nested inside wrapper elements.
      const trimSideDeep = (rootEl, fromStart) => {
        while (true) {
          const node = fromStart ? rootEl.firstChild : rootEl.lastChild;
          if (!node) break;

          if (node.nodeType === Node.COMMENT_NODE) {
            node.remove();
            continue;
          }

          if (node.nodeType === Node.TEXT_NODE) {
            if (isEffectivelyEmptyText(node.textContent)) {
              node.remove();
              continue;
            }
            break;
          }

          if (node.nodeType === Node.ELEMENT_NODE) {
            const tag = node.tagName ? node.tagName.toUpperCase() : '';

            // Direct <br> at the edge
            if (tag === 'BR') {
              node.remove();
              continue;
            }

            // Never recurse into token spans; treat them as content.
            if (!isTokenSpan(node)) {
              // Recurse into wrappers to remove nested trailing/leading <br> and whitespace.
              if (isWrapperTag(tag)) {
                trimSideDeep(node, fromStart);
              }
            }

            // If the edge node is now an empty wrapper, remove it and continue trimming.
            if (!isTokenSpan(node) && isWrapperTag(tag) && elementIsEmpty(node)) {
              node.remove();
              continue;
            }
          }

          break;
        }
      };

      trimSideDeep(container, true);
      trimSideDeep(container, false);

      const out = container.innerHTML;
      return String(out || '').replace(edge, '');
    } catch (_) {
      return String(html ?? '').trim();
    }
  }

  /** True when paste would land inside an existing link (nested <a> is invalid HTML). */
  function isRangeInsideExistingAnchor(range, rootBody) {
    if (!range || !rootBody) return false;

    // Emarsys often wraps the whole editable field in an outer <a> (banner CTA) while
    // TinyMCE's body is an inner span — the outer link is an ancestor of rootBody, not of it.
    try {
      if (rootBody.closest && rootBody.closest("a")) return true;
    } catch (_) {}

    let el = range.startContainer;
    if (el.nodeType === Node.TEXT_NODE) el = el.parentElement;
    else if (el.nodeType !== Node.ELEMENT_NODE) el = el.parentElement;

    const doc = rootBody.ownerDocument;
    const stop = doc && doc.documentElement ? doc.documentElement : null;

    while (el) {
      if (el.nodeType === Node.ELEMENT_NODE && el.tagName === "A") return true;
      if (el === stop) break;
      el = el.parentElement;
    }
    return false;
  }

  function isRangeWithinBody(range, body) {
    if (!range || !body) return false;
    try {
      return body.contains(range.startContainer) && body.contains(range.endContainer);
    } catch (_) {
      return false;
    }
  }

  const PASTE_BIN_SELECTOR = "#mcepastebin";

  function isRangeInPasteBin(range) {
    if (!range) return false;
    let el = range.startContainer;
    if (el && el.nodeType !== Node.ELEMENT_NODE) el = el.parentElement;
    return !!(el && el.closest && el.closest(PASTE_BIN_SELECTOR));
  }

  /** A caret/selection we can paste into: inside this editor's body and not TinyMCE's paste bin. */
  function isUsablePasteRange(range, body) {
    return isRangeWithinBody(range, body) && !isRangeInPasteBin(range);
  }

  function resolvePasteRange(doc, body, savedRange) {
    // TinyMCE's paste plugin moves the selection into a hidden paste bin at the end of the
    // body on Ctrl/Cmd+V keydown, so the live selection is only trusted outside that bin.
    try {
      const sel = doc.getSelection();
      if (sel && sel.rangeCount) {
        const live = sel.getRangeAt(0);
        if (isUsablePasteRange(live, body)) return live.cloneRange();
      }
    } catch (_) {}

    try {
      if (savedRange && isUsablePasteRange(savedRange, body)) return savedRange.cloneRange();
    } catch (_) {}

    return null;
  }

  function unwrapElement(node) {
    const parent = node.parentNode;
    if (!parent) return;
    while (node.firstChild) {
      parent.insertBefore(node.firstChild, node);
    }
    parent.removeChild(node);
  }

  /** True when an inline font-weight value negates semantic bold (e.g. Docs export). */
  function fontWeightDeclIsNonBold(raw) {
    const v = String(raw || "").trim().toLowerCase();
    if (!v) return false;
    if (v === "normal" || v === "lighter" || v === "initial" || v === "unset" || v === "revert") {
      return true;
    }
    if (v === "bold" || v === "bolder") return false;
    const numMatch = v.match(/^(\d{2,3})/);
    if (numMatch) {
      const n = parseInt(numMatch[1], 10);
      if (!Number.isNaN(n) && n <= 450) return true;
    }
    return false;
  }

  /** Default / non-italic inline values (e.g. Sheets export `font-style:normal`). */
  function fontStyleDeclIsNonItalic(raw) {
    const v = String(raw || "").trim().toLowerCase();
    if (!v) return false;
    if (v === "normal" || v === "initial" || v === "unset" || v === "revert") return true;
    if (v === "italic" || v === "oblique") return false;
    return false;
  }

  /** Drop pasted inline defaults so they are not re-serialized on <span>. */
  function shouldOmitSanitizedStyleProp(prop, value) {
    if (prop === "font-weight") return fontWeightDeclIsNonBold(value);
    if (prop === "font-style") return fontStyleDeclIsNonItalic(value);
    return false;
  }

  function unwrapAttributelessSpans(root) {
    if (!root || !root.querySelectorAll) return;
    let changed = true;
    while (changed) {
      changed = false;
      const spans = root.querySelectorAll("span:not([e-token])");
      const list = Array.from(spans);
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const span = list[i];
        if (!span.parentNode) continue;
        if (span.attributes.length !== 0) continue;
        unwrapElement(span);
        changed = true;
      }
    }
  }

  function stripFontWeightFromStyle(node) {
    const style = node.getAttribute("style");
    if (!style) return false;
    let changed = false;
    const next = style
      .replace(/font-weight\s*:\s*[^;]+;?/gi, () => {
        changed = true;
        return "";
      })
      .replace(/\s*;\s*;/g, ";")
      .replace(/^\s*;\s*|\s*;\s*$/g, "")
      .trim();
    if (!changed) return false;
    if (next) node.setAttribute("style", next);
    else node.removeAttribute("style");
    return true;
  }

  function inlineStyleHasNonBoldFontWeight(node) {
    const style = node.getAttribute && node.getAttribute("style");
    if (!style) return false;
    const match = style.match(/font-weight\s*:\s*([^;]+)/i);
    if (!match) return false;
    return fontWeightDeclIsNonBold(match[1]);
  }

  /**
   * Google Docs and similar sources wrap text in <b>/<strong> but set font-weight:normal/400
   * on the tag or inner spans. Strip those overrides and unwrap fake bold containers.
   */
  function normalizeFakeBoldWrappers(root) {
    if (!root || !root.querySelectorAll) return;
    const boldNodes = root.querySelectorAll("b, strong, B, STRONG");
    if (!boldNodes.length) return;

    const list = Array.from(boldNodes);
    list.reverse().forEach((boldEl) => {
      if (!boldEl.parentNode) return;

      let shouldUnwrap = inlineStyleHasNonBoldFontWeight(boldEl);

      const styledInside = boldEl.querySelectorAll("[style]");
      styledInside.forEach((node) => {
        if (inlineStyleHasNonBoldFontWeight(node)) {
          shouldUnwrap = true;
          stripFontWeightFromStyle(node);
        }
      });

      if (inlineStyleHasNonBoldFontWeight(boldEl)) {
        stripFontWeightFromStyle(boldEl);
      }

      if (shouldUnwrap) {
        unwrapElement(boldEl);
      }
    });
  }

  /** Bare link paste labels (Emarsys locales): e.g. `(hyperlink: https://…)`. Longest first for alternation. */
  const MD_LINK_KEYWORDS = [
    'collegamento ipertestuale',
    'lien hypertexte',
    'hiperligação',
    'hiperłącze',
    'hipervínculo',
    'hyperlänk',
    'hyperlink',
    'hiperlink',
    'collegamento',
  ];

  function escapeRegExpForMdLink(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function mdLinkKeywordToRegexSource(keyword) {
    return String(keyword)
      .trim()
      .split(/\s+/)
      .map(escapeRegExpForMdLink)
      .join('\\s+');
  }

  const MD_LINK_KEYWORD_PATTERN = `(?:${MD_LINK_KEYWORDS.map(mdLinkKeywordToRegexSource).join('|')})`;
  const MD_LINK_PREFIX_RE = new RegExp(`^${MD_LINK_KEYWORD_PATTERN}:\\s*`, 'iu');
  const MD_BARE_LINK_IN_TEXT_RE = new RegExp(`\\(${MD_LINK_KEYWORD_PATTERN}:`, 'iu');
  const MD_BARE_LINK_FULL_RE = new RegExp(`^\\(${MD_LINK_KEYWORD_PATTERN}:\\s*[^)]+\\)$`, 'iu');
  const MD_BARE_LINK_CAPTURE_RE = new RegExp(
    `^\\(${MD_LINK_KEYWORD_PATTERN}:\\s*([^)]+)\\)$`,
    'iu'
  );
  const MD_BARE_LINK_SCAN_TOKENS = MD_LINK_KEYWORDS.map((keyword) => `(${keyword}:`);
  const MD_HINT_RE = new RegExp(`(\\*\\*|~~|\\[|\\(${MD_LINK_KEYWORD_PATTERN}:)`, 'iu');

  function escapeHtmlForPlainPaste(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /** Plain clipboard → minimal HTML (\n\n → <br><br>, single \n → <br>). */
  function buildPasteHtmlFromPlainText(plain) {
    const normalized = String(plain ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!normalized.trim()) return '';
    const blocks = normalized.split(/\n\n+/);
    return blocks
      .map((block) => escapeHtmlForPlainPaste(block).replace(/\n/g, '<br>'))
      .join('<br><br>');
  }

  function normalizePasteLinkHref(raw) {
    let href = String(raw || '').trim();
    if (MD_LINK_PREFIX_RE.test(href)) {
      href = href.replace(MD_LINK_PREFIX_RE, '').trim();
    }
    if (!href) return '';
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
      href = 'https://' + href.replace(/^\/+/, '');
    }
    return href;
  }

  function normalizeMarkdownLinkProbe(dest) {
    let probe = String(dest || '').trim();
    if (MD_BARE_LINK_FULL_RE.test(probe)) {
      const m = probe.match(MD_BARE_LINK_CAPTURE_RE);
      if (m) probe = m[1].trim();
    }
    if (MD_LINK_PREFIX_RE.test(probe)) {
      probe = probe.replace(MD_LINK_PREFIX_RE, '').trim();
    }
    return probe;
  }

  const BARE_TEXT_URL_TLDS = new Set(['com', 'net', 'org', 'edu', 'gov']);
  const BARE_TEXT_URL_TLD_ALT = '(?:com|net|org|edu|gov)';

  function bareDomainHostFromCandidate(candidate) {
    let host = String(candidate || '').trim();
    const cut = host.search(/[/?#]/);
    if (cut !== -1) host = host.slice(0, cut);
    return host;
  }

  /** Bare hostnames only (no scheme / www). Protocol and www URLs skip this check elsewhere. */
  function bareTextUrlHasAllowedTld(candidate) {
    const host = bareDomainHostFromCandidate(candidate);
    if (!host) return false;
    const m = host.match(/^[\w][\w.-]*\.([a-z]{2,})$/);
    if (!m) return false;
    return BARE_TEXT_URL_TLDS.has(m[1]);
  }

  function isPlausibleMarkdownLinkTarget(dest) {
    const raw = String(dest || '').trim();
    if (!raw) return false;
    const probe = normalizeMarkdownLinkProbe(raw);
    if (!probe) return false;
    if (/^[\{%]/.test(probe)) return false;
    if (/^https?:\/\//i.test(probe)) return true;
    if (/^mailto:/i.test(probe)) return true;
    if (/^www\./i.test(probe)) return true;
    if (!/^[\w][\w.-]*\.[a-z]{2,}([/?#]|$)/.test(probe)) return false;
    return bareTextUrlHasAllowedTld(probe);
  }

  function textNodeMayContainMarkdown(text) {
    const s = String(text || '');
    if (!s) return false;
    try {
      if (MD_HINT_RE.test(s)) return true;
    } catch (_) {}
    return MD_HINT_RE.test(s);
  }

  function shouldSkipMarkdownTextNode(textNode) {
    const parent = textNode.parentElement;
    if (!parent) return true;
    try {
      if (parent.closest('script, style, template, noscript')) return true;
      if (parent.closest('span[e-token]')) return true;
    } catch (_) {
      return true;
    }
    return false;
  }

  function isTextNodeInsideAnchor(textNode) {
    try {
      return !!(textNode.parentElement && textNode.parentElement.closest('a'));
    } catch (_) {
      return false;
    }
  }

  const TEXT_URL_HINT_RE = new RegExp(
    `(?:https?:\\/\\/|www\\.|[\\w.-]+\\.${BARE_TEXT_URL_TLD_ALT}\\b)`,
    'i'
  );

  function trimTrailingUrlPunctuation(url) {
    let t = String(url || "");
    while (t.length > 0 && /[.,;:!?)}\]'"]$/.test(t)) {
      t = t.slice(0, -1);
    }
    return t;
  }

  function tryMatchTextUrlAt(text, start) {
    const prev = start > 0 ? text[start - 1] : "";
    if (prev === "@" || prev === "/" || prev === ":") return null;

    const slice = text.slice(start);
    if (!slice) return null;

    const bareDomainRe = new RegExp(
      `^[\\w][\\w.-]*\\.${BARE_TEXT_URL_TLD_ALT}\\b[^\\s<>"']*`,
      'i'
    );
    const patterns = [
      /^https?:\/\/[^\s<>"']+/i,
      /^www\.[^\s<>"']+/i,
      bareDomainRe,
    ];

    for (const re of patterns) {
      const m = slice.match(re);
      if (!m) continue;
      const trimmed = trimTrailingUrlPunctuation(m[0]);
      if (!trimmed || trimmed.length < 4) continue;
      if (!isPlausibleMarkdownLinkTarget(trimmed)) continue;
      const href = normalizePasteLinkHref(trimmed);
      if (!href) continue;
      return {
        length: trimmed.length,
        href,
        label: trimmed,
      };
    }
    return null;
  }

  function findNextTextUrlStart(text, from) {
    if (from >= text.length) return text.length;
    let best = text.length;
    const low = text.toLowerCase();
    for (const token of ["http://", "https://", "www."]) {
      const idx = low.indexOf(token, from);
      if (idx !== -1 && idx < best) best = idx;
    }
    const tail = text.slice(from);
    const bareStartRe = new RegExp(`(?<![\\w/@])[\\w][\\w.-]*\\.${BARE_TEXT_URL_TLD_ALT}\\b`);
    const dm = tail.search(bareStartRe);
    if (dm !== -1) {
      const idx = from + dm;
      if (idx < best) best = idx;
    }
    return best;
  }

  function buildTextUrlFragment(text, doc, insideAnchor) {
    const frag = doc.createDocumentFragment();
    const s = String(text ?? "");
    if (!s || insideAnchor) {
      frag.appendChild(doc.createTextNode(s));
      return frag;
    }
    if (!TEXT_URL_HINT_RE.test(s)) {
      frag.appendChild(doc.createTextNode(s));
      return frag;
    }

    let i = 0;
    while (i < s.length) {
      const hit = tryMatchTextUrlAt(s, i);
      if (hit) {
        const a = doc.createElement("a");
        a.setAttribute("href", hit.href);
        a.appendChild(doc.createTextNode(hit.label));
        frag.appendChild(a);
        i += hit.length;
        continue;
      }

      const next = findNextTextUrlStart(s, i + 1);
      if (next >= s.length) {
        frag.appendChild(doc.createTextNode(s.slice(i)));
        break;
      }
      frag.appendChild(doc.createTextNode(s.slice(i, next)));
      i = next;
    }

    return frag;
  }

  function textNodeMayContainTextUrl(text) {
    return TEXT_URL_HINT_RE.test(String(text || ""));
  }

  function applyTextUrlsInTextNodes(root) {
    if (!root) return;
    const doc = root.ownerDocument || document;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    for (let ni = textNodes.length - 1; ni >= 0; ni -= 1) {
      const textNode = textNodes[ni];
      if (!textNode.parentNode || shouldSkipMarkdownTextNode(textNode)) continue;
      if (isTextNodeInsideAnchor(textNode)) continue;
      const value = textNode.textContent || "";
      if (!textNodeMayContainTextUrl(value)) continue;

      const replacement = buildTextUrlFragment(value, doc, false);
      if (fragmentEqualsSingleUnchangedText(replacement, value)) continue;
      textNode.parentNode.replaceChild(replacement, textNode);
    }
  }

  function tryMatchMarkdownLink(text, start) {
    if (text[start] === '[') {
      const slice = text.slice(start);
      const m = slice.match(/^\[([^\]]+)\]\(([^)]+)\)/);
      if (!m || !isPlausibleMarkdownLinkTarget(m[2])) return null;
      return {
        length: m[0].length,
        label: m[1],
        href: normalizePasteLinkHref(m[2]),
      };
    }
    const bare = text.slice(start).match(MD_BARE_LINK_CAPTURE_RE);
    if (!bare || !isPlausibleMarkdownLinkTarget(bare[0])) return null;
    const href = normalizePasteLinkHref(bare[1]);
    if (!href) return null;
    return {
      length: bare[0].length,
      label: normalizeMarkdownLinkProbe(bare[1].trim()) || bare[1].trim(),
      href,
    };
  }


  function buildMarkdownFragment(text, doc, opts) {
    const frag = doc.createDocumentFragment();
  const s = String(text ?? '');
    if (!s) return frag;
    if (!textNodeMayContainMarkdown(s)) {
      frag.appendChild(doc.createTextNode(s));
      return frag;
    }

    let i = 0;
    while (i < s.length) {
      if (opts.allowLink && !opts.insideAnchor) {
        const link = tryMatchMarkdownLink(s, i);
        if (link) {
          const a = doc.createElement('a');
          a.setAttribute('href', link.href);
          const labelFrag = buildMarkdownFragment(link.label, doc, Object.assign({}, opts, { insideAnchor: true }));
          while (labelFrag.firstChild) a.appendChild(labelFrag.firstChild);
          if (!a.childNodes.length) a.appendChild(doc.createTextNode(link.label));
          frag.appendChild(a);
          i += link.length;
          continue;
        }
      }

      if (opts.allowBold && s.startsWith('**', i)) {
        const m = s.slice(i).match(/^\*\*([^*]+)\*\*/);
        if (m) {
          const el = doc.createElement('strong');
          const inner = buildMarkdownFragment(m[1], doc, opts);
          while (inner.firstChild) el.appendChild(inner.firstChild);
          frag.appendChild(el);
          i += m[0].length;
          continue;
        }
      }

      if (opts.allowStrike && s.startsWith('~~', i)) {
        const m = s.slice(i).match(/^~~([^~]+)~~/);
        if (m) {
          const el = doc.createElement('strike');
          const inner = buildMarkdownFragment(m[1], doc, opts);
          while (inner.firstChild) el.appendChild(inner.firstChild);
          frag.appendChild(el);
          i += m[0].length;
          continue;
        }
      }

      const nextSpecial = (() => {
        let idx = s.length;
        const candidates = ['**', '~~', '[', ...MD_BARE_LINK_SCAN_TOKENS];
        for (const token of candidates) {
          const at = s.indexOf(token, i + 1);
          if (at !== -1 && at < idx) idx = at;
        }
        return idx;
      })();

      frag.appendChild(doc.createTextNode(s.slice(i, nextSpecial)));
      i = nextSpecial;
    }

    return frag;
  }

  function fragmentEqualsSingleUnchangedText(frag, original) {
    if (frag.childNodes.length !== 1) return false;
    const only = frag.firstChild;
    return only.nodeType === Node.TEXT_NODE && only.textContent === original;
  }

  function applyMarkdownInTextNodes(root, mdOpts) {
    if (!root || !mdOpts) return;
    const doc = root.ownerDocument || document;
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);

    for (let ni = textNodes.length - 1; ni >= 0; ni -= 1) {
      const textNode = textNodes[ni];
      if (!textNode.parentNode || shouldSkipMarkdownTextNode(textNode)) continue;
      const value = textNode.textContent || '';
      if (!textNodeMayContainMarkdown(value)) continue;

      const nodeOpts = {
        allowBold: !!mdOpts.allowBold,
        allowStrike: !!mdOpts.allowStrike,
        allowLink: !!mdOpts.allowLink && !isTextNodeInsideAnchor(textNode),
        insideAnchor: isTextNodeInsideAnchor(textNode),
      };

      const hasAny =
        (nodeOpts.allowBold && value.includes('**')) ||
        (nodeOpts.allowStrike && value.includes('~~')) ||
        (nodeOpts.allowLink && (value.includes('[') || MD_BARE_LINK_IN_TEXT_RE.test(value)));

      if (!hasAny) continue;

      const replacement = buildMarkdownFragment(value, doc, nodeOpts);
      if (fragmentEqualsSingleUnchangedText(replacement, value)) continue;
      textNode.parentNode.replaceChild(replacement, textNode);
    }
  }

  function sanitizeHTML(html, options) {
    const opts = options || {};
    const allowAnchor =
      opts.allowAnchor !== undefined ? !!opts.allowAnchor : !!config.allowAnchor;

    html = trimClipboardContentEdges(html);
    html = html.replace(/<meta[^>]+>/gi, "");
  
    const container = document.createElement("div");
    container.innerHTML = html;

    // Remove <style> / <script> entirely (do NOT preserve their text children)
    try {
      container.querySelectorAll('style, script').forEach((n) => n.remove());
    } catch (_) {}

    // Remove HTML comments that can come from sources like Google Sheets
    try {
      const commentWalker = document.createTreeWalker(container, NodeFilter.SHOW_COMMENT, null, false);
      const comments = [];
      while (commentWalker.nextNode()) comments.push(commentWalker.currentNode);
      comments.forEach((c) => c && c.remove && c.remove());
    } catch (_) {}

    normalizeFakeBoldWrappers(container);

    if (config.convertMarkdown && opts.applyMarkdown !== false) {
      applyMarkdownInTextNodes(container, {
        allowBold: !!config.allowBold,
        allowStrike: !!config.allowStrikethrough,
        allowLink: !!allowAnchor,
      });
    }

    if (config.convertTextUrls && allowAnchor && opts.applyTextUrls !== false) {
      applyTextUrlsInTextNodes(container);
    }

    const allowedTags = new Set(["SPAN", "BR"]); // always allow SPAN/BR (tokens + line breaks)
    if (config.allowBold) {
      allowedTags.add("B"); allowedTags.add("STRONG");
    }
    if (config.allowItalic) {
      allowedTags.add("EM"); allowedTags.add("I");
    }
    if (config.allowStrikethrough) {
      allowedTags.add("STRIKE");
    }
    if (config.allowUnderline) {
      allowedTags.add("U");
    }
    if (config.allowSuperscript) {
      allowedTags.add("SUP");
    }
    if (allowAnchor) {
      allowedTags.add("A");
    }
  
    const allowedStyleProps = [];
    if (config.allowBold) allowedStyleProps.push("font-weight");
    if (config.allowItalic) allowedStyleProps.push("font-style");
    if (config.allowUnderline || config.allowStrikethrough) allowedStyleProps.push("text-decoration");
  
    const tokenAllowedAttrs = new Set([
      "e-token",
      "token-template",
      "token-content",
      "token-meta",
      "class",
      "contenteditable"
    ]);
  
    const walker = document.createTreeWalker(
      container,
      NodeFilter.SHOW_ELEMENT,
      null,
      false
    );
  
    const nodes = [];
    while (walker.nextNode()) {
      nodes.push(walker.currentNode);
    }
  
    nodes.forEach(node => {
  
      const tag = node.tagName;
  
      // 🔥 Remove disallowed tags but keep children
      if (!allowedTags.has(tag)) {
        const parent = node.parentNode;
        while (node.firstChild) {
          parent.insertBefore(node.firstChild, node);
        }
        parent.removeChild(node);
        return;
      }
  
      // 🔥 Replace <span>&nbsp;</span> with normal space
      if (
        tag === "SPAN" &&
        node.attributes.length === 0 &&
        node.innerHTML.trim() === "&nbsp;"
      ) {
        node.replaceWith(document.createTextNode(" "));
        return;
      }
  
      // 🔥 Remove all data-* attributes
      [...node.attributes].forEach(attr => {
        if (attr.name.startsWith("data-")) {
          node.removeAttribute(attr.name);
        }
      });
  
      // 🔥 Special handling for <a>
      if (tag === "A") {
        [...node.attributes].forEach(attr => {
          if (attr.name !== "href") {
            node.removeAttribute(attr.name);
          }
        });
      }
  
      // 🔥 Special handling for <span e-token>
      else if (tag === "SPAN" && node.hasAttribute("e-token")) {
  
        [...node.attributes].forEach(attr => {
          if (
            attr.name !== "style" &&
            !tokenAllowedAttrs.has(attr.name)
          ) {
            node.removeAttribute(attr.name);
          }
        });
      }
  
      // 🔥 Normal span handling
      else {
        [...node.attributes].forEach(attr => {
          if (attr.name !== "style") {
            node.removeAttribute(attr.name);
          }
        });
      }
  
      // 🔥 Clean inline styles
      const style = node.getAttribute("style");

      if (style) {
      
        // 🔥 If this is a token span, preserve all styles
        if (node.tagName === "SPAN" && node.hasAttribute("e-token")) {
          // Do nothing — keep original style intact
        }
      
        // 🔥 Otherwise restrict styles
        else {
          const cleaned = [];
      
          allowedStyleProps.forEach(prop => {
            const match = style.match(
              new RegExp(prop + "\\s*:\\s*([^;]+)", "i")
            );
            if (match) {
              let value = match[1].trim();
              if (shouldOmitSanitizedStyleProp(prop, value)) return;
              if (prop === "text-decoration") {
                // Only keep underline/line-through based on settings
                const parts = value.split(/\s+/).filter(Boolean);
                const kept = parts.filter((p) => {
                  const v = p.toLowerCase();
                  if (v === "underline") return !!config.allowUnderline;
                  if (v === "line-through") return !!config.allowStrikethrough;
                  return false;
                });
                if (!kept.length) return;
                value = kept.join(" ");
              }
              cleaned.push(`${prop}: ${value}`);
            }
          });
      
          if (cleaned.length) {
            node.setAttribute("style", cleaned.join("; "));
          } else {
            node.removeAttribute("style");
          }
        }
      }
    });

    // Unwrap <span> with no attributes left (e.g. after dropping font-style:normal).
    unwrapAttributelessSpans(container);
  
    return container.innerHTML;
  }
  


  function patchEditor(ed) {
    if (!ed || activePatches.has(ed.id)) return;

    if (!ed.initialized) {
      ed.on("init", () => patchEditor(ed));
      return;
    }

    const body = ed.getBody();
    const doc = ed.getDoc();
    if (!body || !doc) return;

    console.log("[Gem][CustomPaste] Patching live editor:", ed.id);

    let savedRange = null;
    let bypassRichPasteUntil = 0;

    function saveCaret() {
      try {
        const sel = doc.getSelection();
        if (!sel || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        if (isUsablePasteRange(range, body)) savedRange = range.cloneRange();
      } catch (_) {}
    }

    function onKeyDownForPaste(event) {
      try {
        const mod = event.metaKey || event.ctrlKey;
        if (mod && event.shiftKey && !event.altKey && (event.key === 'v' || event.key === 'V' || event.code === 'KeyV')) {
          bypassRichPasteUntil = Date.now() + 3000;
        }
      } catch (_) {}
      saveCaret();
    }

    function removePasteBins() {
      try {
        body.querySelectorAll(PASTE_BIN_SELECTOR).forEach((n) => n.remove());
      } catch (_) {}
    }

    function applyPasteRangeToEditor(range) {
      const sel = doc.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
      ed.selection.setRng(range);
    }

    function insertSanitizedAtRange(range, cleaned) {
      try {
        // mceInsertContent does not reliably replace a non-collapsed range here; delete explicitly.
        if (!range.collapsed) {
          range.deleteContents();
          range.collapse(true);
        }
        applyPasteRangeToEditor(range);
      } catch (err) {
        console.warn("[Gem][CustomPaste] Could not apply paste range; inserting at current caret", err);
      }
      ed.execCommand("mceInsertContent", false, cleaned);
      ed.nodeChanged();
    }

    function handlePaste(event) {
      // If disabled, let Emarsys handle paste normally.
      if (!config.enabled) return;
      if (Date.now() < bypassRichPasteUntil) return;

      const clipboard = event.clipboardData;
      if (!clipboard) return;

      let html = clipboard.getData("text/html");
      const plain = clipboard.getData("text/plain");

      if (!html && plain && (config.convertMarkdown || config.convertTextUrls)) {
        html = buildPasteHtmlFromPlainText(plain);
      }
      if (!html) return;

      html = trimClipboardContentEdges(html);

      // Capture selection before we cancel native paste (browser may collapse it afterward).
      const pasteRange = resolvePasteRange(doc, body, savedRange);
      if (!pasteRange) {
        console.warn("[Gem][CustomPaste] No caret inside editor for", ed.id, "— using native paste");
        return;
      }

      let cleaned;
      try {
        const insideExistingLink = isRangeInsideExistingAnchor(pasteRange, body);
        const allowAnchorInPaste = config.allowAnchor && !insideExistingLink;
        if (insideExistingLink && config.allowAnchor) {
          console.log("[Gem][CustomPaste] Paste inside existing link — stripping pasted anchors");
        }
        cleaned = sanitizeHTML(html, { allowAnchor: allowAnchorInPaste });
      } catch (err) {
        console.warn("[Gem][CustomPaste] Sanitize failed — using native paste", err);
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      // We stop TinyMCE's paste handler, so it never cleans up its paste bin.
      removePasteBins();
      insertSanitizedAtRange(pasteRange, cleaned);
    }

    // Document-level capture so the caret is saved on Ctrl/Cmd+V keydown before TinyMCE's
    // paste plugin moves the selection into its paste bin.
    doc.addEventListener("keydown", onKeyDownForPaste, true);
    doc.addEventListener("keyup", saveCaret, true);
    doc.addEventListener("mouseup", saveCaret, true);
    body.addEventListener("focus", saveCaret);
    body.addEventListener("paste", handlePaste, true);

    activePatches.set(ed.id, {
      destroy() {
        doc.removeEventListener("keydown", onKeyDownForPaste, true);
        doc.removeEventListener("keyup", saveCaret, true);
        doc.removeEventListener("mouseup", saveCaret, true);
        body.removeEventListener("focus", saveCaret);
        body.removeEventListener("paste", handlePaste, true);
      }
    });
  }

  function cleanupDestroyedEditors() {
    const liveIds = new Set((window.tinymce && window.tinymce.editors ? window.tinymce.editors : []).map(e => e.id));

    for (const [id, patch] of activePatches.entries()) {
      if (!liveIds.has(id)) {
        console.log("[Gem][CustomPaste] Cleaning up destroyed editor:", id);
        patch.destroy();
        activePatches.delete(id);
      }
    }
  }

  function syncEditors() {
    if (!config.enabled) return;
    cleanupDestroyedEditors();
    (window.tinymce && window.tinymce.editors ? window.tinymce.editors : []).forEach(patchEditor);
  }

  function waitForTinyMceAndBody(start) {
    const maxMs = 20000;
    const tick = () => {
      if (document.body && window.tinymce && Array.isArray(window.tinymce.editors)) {
        start();
        return;
      }
      if (Date.now() - begin > maxMs) return;
      setTimeout(tick, 250);
    };
    const begin = Date.now();
    tick();
  }

  waitForTinyMceAndBody(() => {
    // Initial sync
    syncEditors();

    // Watch for DOM changes (Emarsys duplication)
    domObserver = new MutationObserver(() => {
      syncEditors();
    });

    domObserver.observe(document.body, {
      childList: true,
      subtree: true
    });

    console.log("[Gem][CustomPaste] Dynamic TinyMCE 4 patch installed.");
  });
})();
