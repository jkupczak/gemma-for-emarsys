console.log("[Gem] welcome-modal.js loaded");

const GEM_WELCOME_DISMISSED_VERSION_KEY = "welcomeModalDismissedVersion";

/** @type {Record<string, string[]>} */
const GEM_WELCOME_WHATS_NEW = {
  "19.0.0": [
    "Copy/Paste Blocks on the content block toolbar copies one block or a selection of blocks, then pastes them above or below another block in the language you are editing.",
  ],
  "18.0.0": [
    "Gemma Snippets can use personalization tokens or custom ESL, with location-specific variants for subject, preview text, body, conditions, and ALT text.",
    "Keyword swap rules can be limited to specific locations; quick-insert respects variants for where you are editing.",
    "Gemma Bookmarks save and reopen Emarsys pages from the side nav and Command Palette.",
    "Quick-insert search shows 25 results at a time with Load more; personalization tokens show folder names in the menu.",
    "Shared text-run matching improves highlighting, find-and-replace, and keyword swap across formatted HTML.",
    "Email Basics campaign variables use auto-growing textareas; ESL validation covers the snippet modal.",
  ],
};

const GEM_WELCOME_QUICK_SHORTCUTS = [
  { combo: (mod) => `${mod}+P`, label: "Command Palette" },
  { combo: (mod) => `${mod}+G`, label: "Gemma Settings" },
  { combo: (mod) => `${mod}+S`, label: "Save email (campaign editor)" },
  { combo: (mod) => `${mod}+Shift+F`, label: "Standard ↔ Focus Layout" },
  { combo: (mod) => `${mod}+Shift+M`, label: "Mobile Sidepanel" },
  { combo: (mod) => `${mod}+Shift+V`, label: "Paste plain text" },
  { combo: () => "Double-click", label: "ESL token, personalization token, or editable image" },
];

/**
 * @typedef {{ title: string, body: string, keywords?: string, bodyHtml?: string }} WelcomeFeatureItem
 * @typedef {{ id: string, title: string, items: WelcomeFeatureItem[] }} WelcomeSection
 */

/** @type {WelcomeSection[]} */
function buildWelcomeSections(mod, altPeek, detailsOverlayMod, panelShortcut) {
  return [
    {
      id: "move-faster",
      title: "Move faster",
      items: [
        {
          title: "Command Palette",
          keywords: "palette search pin command",
          body: `Press ${mod}+P (or ${mod}+Shift+P) to search campaign panels, Gemma tools, navigation links, open campaigns, and bookmarks. Pin favorites so they stay at the top.`,
        },
        {
          title: "Gemma panels",
          keywords: "settings campaigns notes bookmarks navigation",
          body: `Open Gemma Settings (${panelShortcut("G")}), Gemma Campaigns (${panelShortcut("/")}), Gemma Notes (${panelShortcut(";")}), and Gemma Bookmarks (${panelShortcut("'")}) from the left navigation or the palette. Panel shortcuts close the others when one opens.`,
        },
        {
          title: "Gemma Bookmarks",
          keywords: "bookmark save url link",
          body: "Save Emarsys pages you visit often, reorder them, and jump back from the Bookmarks panel or the Command Palette.",
        },
        {
          title: "Save menu extras",
          keywords: "share duplicate finish link name",
          body: "Use the save button’s overflow menu to copy a shareable link, copy the campaign name, duplicate the campaign, or finish editing (in Focus Layout).",
        },
      ],
    },
    {
      id: "snippets",
      title: "Gemma Snippets",
      items: [
        {
          title: "Your snippet library",
          keywords: "drag drop import export category favorite pin",
          body: "Create ESL snippets in the Gemma Snippets panel—organize with categories, favorites, and pins. Drag snippets into the email, or import and export JSON to share with your team.",
        },
        {
          title: "Code or personalization",
          keywords: "token picker personalization",
          body: "A snippet’s main content can be custom ESL or a linked Emarsys personalization token, with the same picker style Emarsys uses elsewhere.",
        },
        {
          title: "Location variants",
          keywords: "subject preheader body conditions alt variant",
          body: "Add variants when subject line, preview text, body, conditional fields, or image ALT text need different content than the default. Inserts, keyword swap, and quick-insert use the right version for where you’re editing.",
        },
        {
          title: "Keyword swap",
          keywords: "keyword toolbar subject preheader",
          body: "Define keywords on a snippet and swap them from the content block toolbar, subject line, preview text, or conditional inputs. Limit each rule to specific locations when you need tighter control.",
        },
        {
          title: "Quick insert menu",
          keywords: "right click context menu token shortcut",
          body: `Right-click (or ${mod}+right-click, depending on your setting) in an editable field to open the token menu—search Gemma snippets and personalization tokens, assign number shortcuts, and insert at the caret.`,
        },
        {
          title: "Convert ESL to tokens",
          keywords: "convert esl token toolbar",
          bodyHtml: `Turn plain ESL in the editor into a proper token with the convert icon <span class="gem-e-icon"></span> in the toolbar, Email Basics fields, or the Snippets panel.`,
          body: "",
        },
      ],
    },
    {
      id: "find-fill-edit",
      title: "Find, fill, and edit text",
      items: [
        {
          title: "Gemma Find and Replace",
          keywords: "search replace subject body alt preset",
          body: "Search and replace across the subject line, preview text, email body, and image ALT text—with saved presets and support for text split across bold, italic, and other inline formatting.",
        },
        {
          title: "Gemma Magic Fill (beta)",
          keywords: "json placeholder magic fill locale",
          body: "Paste JSON whose keys match [[placeholders]] in your campaign, scan what will change, and apply values across languages when your JSON is structured by locale.",
        },
        {
          title: "Copy/Paste Blocks",
          keywords: "copy paste block toolbar duplicate multiple template language",
          body: "Use the Copy/Paste Blocks icon on the content block toolbar to copy the current block, or choose Copy Multiple Blocks and click the blocks you want. Paste them above or below another block in the language you are editing. Paste is available when the email uses the same template as the copied blocks.",
        },
        {
          title: "Rich Paste",
          keywords: "paste bold italic underline link plain",
          body: `Keep bold, italic, underline, links, and more when pasting from Word, Google Docs, or another content block. Use ${mod}+Shift+V when you want plain text instead.`,
        },
        {
          title: "ESL validation",
          keywords: "validate esl ok submit snippet",
          body: "Gemma validates ESL as you edit—including in the snippet modal—and keeps OK disabled until validation finishes so invalid code is harder to save by mistake.",
        },
      ],
    },
    {
      id: "see-more",
      title: "See more while you edit",
      items: [
        {
          title: "Focus Layout",
          keywords: "focus layout expand preview",
          body: `Expand the preview area (${mod}+Shift+F, the purple expand control, or the Command Palette). Focus Layout gives you a larger canvas without leaving Emarsys.`,
        },
        {
          title: "Mobile Sidepanel",
          keywords: "mobile preview sidepanel",
          body: `Preview mobile layout beside desktop while you edit. Toggle it from settings or ${mod}+Shift+M and resize by dragging.`,
        },
        {
          title: "Preview overlays",
          keywords: "links alt visibility editables peek overlay",
          body: `Highlight links, ALT text, block visibility, and editable regions from the preview toolbar or Command Palette. Hold ${altPeek} to peek at the email without overlays. While peeking, add Shift to hide targeted blocks, or Control to show raw token code in the preview. ${altPeek}+Control+Shift combines all three. Double-tap ${altPeek} for the campaign details overlay.`,
        },
        {
          title: "Gemma Block Visibility",
          keywords: "targeting segment audience mobile hidden",
          body: "See a list of blocks with audience or device rules, with on-preview overlays so targeting is obvious at a glance.",
        },
        {
          title: "Blocks panel",
          keywords: "pin hide columns blocks grid",
          body: "Pin blocks to the top, hide blocks you are not using, switch between 1–3 columns, and keep section headers visible while you scroll.",
        },
      ],
    },
    {
      id: "qa",
      title: "QA before you send",
      items: [
        {
          title: "Gemma Preflight",
          keywords: "preflight accessibility links images languages",
          body: "Track text highlights, accessibility, links, and images across language versions. Issue counts stay with each campaign and show on Gemma Campaigns rows.",
        },
        {
          title: "Compare and review",
          keywords: "compare languages versions esl review links",
          body: "From the Command Palette, jump to Compare Previews, Compare Languages, Compare Versions, Compare ESL Usage, Review Links, and related campaign views.",
        },
        {
          title: "Share screenshot",
          keywords: "screenshot share capture",
          body: "Capture and share a campaign screenshot for reviews without leaving the editor.",
        },
        {
          title: "Text highlighting",
          keywords: "highlight terms preflight text analysis",
          body: "When you configure highlight terms in Settings, Gemma marks matches in the preview—even when formatting splits the phrase across tags.",
        },
      ],
    },
    {
      id: "images-links",
      title: "Images, links, and media",
      items: [
        {
          title: "Image Picker",
          keywords: "image recent favorite media database",
          body: "The Image Properties dialog includes Recent Images, Favorite Images, and embedded Media Database browsing with search, grid/table views, and useful metadata.",
        },
        {
          title: "Favorite Images",
          keywords: "star favorite alt width metadata",
          body: "Star assets you reuse, group them, and optionally store alt text and width so Gemma can pre-fill fields when you insert.",
        },
        {
          title: "Link editor",
          keywords: "url recent links",
          body: "Focus lands in the URL field immediately; recent URLs can appear as you type (when enabled in Settings).",
        },
        {
          title: "Media Database popup",
          keywords: "mediadb zebra columns icons",
          body: "Optional zebra rows, column toggles, and larger file icons—configured from Gemma Settings.",
        },
      ],
    },
    {
      id: "campaign-list",
      title: "Campaign list and workflow",
      items: [
        {
          title: "Gemma Campaigns",
          keywords: "recent campaigns pin duplicate preflight unsaved",
          body: "Your recent emails in the left nav—pin rows, duplicate, copy share links, and see badges for unsaved changes or Preflight issues.",
        },
        {
          title: "List preview",
          keywords: "sidebar preview arrow keys",
          body: "Preview campaigns in a side panel on the email list without opening each one. Use arrow keys to step through previews when the panel is open.",
        },
        {
          title: "Row actions",
          keywords: "overflow duplicate delete toast",
          body: "Overflow menus on the list support duplicate, delete, and other actions you enable in Settings—with Gemma toasts instead of browser alerts.",
        },
        {
          title: "Category filter",
          keywords: "category filter campaign list",
          body: "When your account exposes campaign categories, filter the list by category from the Gemma control above the grid.",
        },
      ],
    },
    {
      id: "settings-polish",
      title: "Settings, data, and polish",
      items: [
        {
          title: "Gemma Settings",
          keywords: "accent theme toolbar preflight paste",
          body: "Accent color, toolbar buttons, Rich Paste rules, Preflight options, tab title patterns, snippet menu behavior, and more—tune Gemma to match how your team works.",
        },
        {
          title: "Custom shortcuts",
          keywords: "keyboard shortcut bind palette",
          body: "Assign your own keys to Command Palette actions.",
        },
        {
          title: "Color swatches",
          keywords: "color picker preset remember",
          body: "Gemma remembers colors you pick in the editor and can show preset swatches at the top of the color picker.",
        },
        {
          title: "Backup and storage",
          keywords: "export import backup sync storage",
          body: "Export or import a full Gemma backup by category, and see how much Chrome storage your data uses.",
        },
        {
          title: "Tab titles and draft alerts",
          keywords: "tab title unsaved emoji browser",
          body: "Browser tabs can show your campaign name (with optional patterns in Settings). Unsaved drafts can show a reminder in the tab until you save.",
        },
        {
          title: "Save progress and growing fields",
          keywords: "save header preheader textarea expand",
          body: "A save progress indicator appears in the editor header when Emarsys is saving. Email Basics fields grow as you type for easier editing.",
        },
        {
          title: "Double-click to edit",
          keywords: "double click esl personalization image",
          body: "Double-click ESL tokens, personalization tokens, or editable images in the preview to open their editors quickly.",
        },
        {
          title: "Relogin helper",
          keywords: "relogin login account select",
          body: "When Emarsys shows the account re-login screen, Gemma can auto-select your account so you get back to work faster.",
        },
      ],
    },
  ];
}

function welcomeModKey() {
  return typeof window.GEM_MOD_KEY !== "undefined" ? window.GEM_MOD_KEY : "CTRL";
}

function welcomePanelShortcut(key) {
  return typeof window.gemPanelShortcutLabel === "function"
    ? window.gemPanelShortcutLabel(key)
    : `${welcomeModKey()}+${key}`;
}

function escapeWelcomeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isCampaignEditorPage() {
  try {
    const url = new URL(window.location.href);
    if (!(url.pathname || "").includes("bootstrap.php")) return false;
    return (url.searchParams.get("r") || "").trim() === "contentBlocks/campaign";
  } catch (_) {
    return false;
  }
}

function getManifestVersion() {
  try {
    return chrome.runtime.getManifest().version;
  } catch (_) {
    return "";
  }
}

function persistWelcomeDismissed() {
  const version = getManifestVersion();
  if (!version || !chrome?.storage?.sync) return;
  chrome.storage.sync.set({ [GEM_WELCOME_DISMISSED_VERSION_KEY]: version });
}

function normalizeSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function itemSearchBlob(item) {
  return normalizeSearchText(`${item.title} ${item.body} ${item.keywords || ""}`);
}

function renderWhatsNewBlock(version) {
  const bullets = GEM_WELCOME_WHATS_NEW[version];
  if (!bullets || !bullets.length) return "";
  return `
    <section id="gem-welcome-section-whats-new" class="gem-welcome-section gem-welcome-section--whats-new">
      <h3 class="gem-welcome-section__title">What’s new in ${escapeWelcomeHtml(version)}</h3>
      <ul class="gem-welcome-whats-new">
        ${bullets.map((line) => `<li>${escapeWelcomeHtml(line)}</li>`).join("")}
      </ul>
    </section>
  `;
}

function renderWelcomeGuideContent(options = {}) {
  const mod = welcomeModKey();
  const altPeek = window.GEM_IS_MAC ? "Option" : "Alt";
  const detailsOverlayMod = window.GEM_IS_MAC ? "Control+Option" : "Ctrl+Alt";
  const sections = buildWelcomeSections(mod, altPeek, detailsOverlayMod, welcomePanelShortcut);
  const version = getManifestVersion();
  const showWhatsNew = !!options.showWhatsNew && GEM_WELCOME_WHATS_NEW[version]?.length;

  /** @type {string[]} */
  const tocParts = [];
  if (showWhatsNew) {
    tocParts.push(
      `<a class="gem-welcome-toc__link gem-welcome-toc__link--whats-new" href="#gem-welcome-section-whats-new" data-gem-welcome-toc="whats-new">What’s new</a>`
    );
  }
  sections.forEach((sec) => {
    tocParts.push(
      `<a class="gem-welcome-toc__link" href="#gem-welcome-section-${sec.id}" data-gem-welcome-toc="${sec.id}">${escapeWelcomeHtml(sec.title)}</a>`
    );
  });
  tocParts.push(
    `<a class="gem-welcome-toc__link" href="#gem-welcome-section-shortcuts" data-gem-welcome-toc="shortcuts">Shortcuts</a>`
  );
  const tocLinks = tocParts.join("");

  const sectionHtml = sections
    .map((sec) => {
      const cards = sec.items
        .map((item) => {
          const bodyInner = item.bodyHtml || escapeWelcomeHtml(item.body);
          return `
            <article class="gem-welcome-card" data-gem-welcome-search="${escapeWelcomeHtml(itemSearchBlob(item))}">
              <h4 class="gem-welcome-card__title">${escapeWelcomeHtml(item.title)}</h4>
              <p class="gem-welcome-card__body">${bodyInner}</p>
            </article>
          `;
        })
        .join("");
      return `
        <section id="gem-welcome-section-${sec.id}" class="gem-welcome-section" data-gem-welcome-section="${sec.id}">
          <h3 class="gem-welcome-section__title">${escapeWelcomeHtml(sec.title)}</h3>
          <div class="gem-welcome-cards">${cards}</div>
        </section>
      `;
    })
    .join("");

  const shortcutsHtml = GEM_WELCOME_QUICK_SHORTCUTS.map(({ combo, label }) => {
    const keys = typeof combo === "function" ? combo(mod) : combo;
    return `<li><kbd class="gem-welcome-kbd">${escapeWelcomeHtml(keys)}</kbd><span>${escapeWelcomeHtml(label)}</span></li>`;
  }).join("");

  return `
    <nav class="gem-welcome-toc" aria-label="Feature guide sections">
      <div class="gem-welcome-toc__inner gem-scrollable">${tocLinks}</div>
    </nav>
    <div class="gem-welcome-guide-main gem-scrollable" id="gem-welcome-guide-scroll">
      <p class="gem-welcome-intro" id="gem-welcome-intro">
        Browse what Gemma can do below, or search by keyword. For every keyboard shortcut (including ones you create), open
        <strong>Gemma Settings</strong> and choose <strong>Keyboard Shortcuts</strong>.
      </p>
      <label class="gem-welcome-search-wrap">
        <span class="gem-welcome-search-label">Search features</span>
        <input type="search" class="e-input gem-welcome-search" id="gem-welcome-search" placeholder="Preflight, snippets, paste…" autocomplete="off" />
      </label>
      ${showWhatsNew ? renderWhatsNewBlock(version) : ""}
      ${sectionHtml}
      <section id="gem-welcome-section-shortcuts" class="gem-welcome-section gem-welcome-section--shortcuts">
        <h3 class="gem-welcome-section__title">Handy shortcuts to try first</h3>
        <ul class="gem-welcome-shortcut-list">${shortcutsHtml}</ul>
      </section>
    </div>
  `;
}

function createWelcomeModalHTML(options = {}) {
  const version = getManifestVersion();
  const subtitle = options.showWhatsNew
    ? `Updated to version ${version}. Here’s what’s included.`
    : "Tools, shortcuts, and quality checks on top of the Emarsys email editor.";

  return `
    <div class="gem-welcome-modal gem-layer-modal" id="gem-welcome-modal">
      <div class="gem-welcome-modal__panel gem-welcome-guide-panel" role="dialog" aria-modal="true" aria-labelledby="gem-welcome-modal-title" aria-describedby="gem-welcome-intro">
        <div class="gem-welcome-modal__header">
          <div>
            <div id="gem-welcome-modal-title" class="gem-welcome-guide-panel__title">Welcome to Gemma</div>
            <p class="gem-welcome-guide-panel__subtitle">${escapeWelcomeHtml(subtitle)}</p>
          </div>
          <button type="button" class="e-btn e-btn-borderless e-btn-onlyicon gem-welcome-modal__close" aria-label="Close">
            ✕
          </button>
        </div>
        <div class="gem-welcome-guide-layout">
          ${renderWelcomeGuideContent(options)}
        </div>
        <div class="gem-welcome-modal__footer gem-welcome-guide-footer">
          <div class="gem-welcome-guide-actions" role="group" aria-label="Try Gemma">
            <button type="button" class="e-btn gem-welcome-action" data-gem-welcome-action="palette">Try Command Palette</button>
            <button type="button" class="e-btn gem-welcome-action" data-gem-welcome-action="snippets">Open Gemma Snippets</button>
            <button type="button" class="e-btn gem-welcome-action" data-gem-welcome-action="shortcuts">Keyboard shortcuts</button>
          </div>
          <div class="gem-welcome-guide-footer__primary">
            <button type="button" class="e-btn e-btn-primary" id="gem-welcome-modal-got-it">Got it</button>
            <button type="button" class="e-btn" id="gem-welcome-modal-settings">Open Gemma Settings</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function applyWelcomeSearch(modal, query) {
  const q = normalizeSearchText(query);
  const cards = modal.querySelectorAll(".gem-welcome-card");
  const sections = modal.querySelectorAll(".gem-welcome-section[data-gem-welcome-section]");
  let anyVisible = false;

  cards.forEach((card) => {
    const blob = card.getAttribute("data-gem-welcome-search") || "";
    const match = !q || blob.includes(q);
    card.hidden = !match;
    if (match) anyVisible = true;
  });

  sections.forEach((section) => {
    const visibleCards = section.querySelectorAll(".gem-welcome-card:not([hidden])");
    const hideSection = q.length > 0 && visibleCards.length === 0;
    section.hidden = hideSection;
    section.classList.toggle("gem-welcome-section--filtered-empty", hideSection);
  });

  const whatsNew = modal.querySelector("#gem-welcome-section-whats-new");
  if (whatsNew && q) {
    const whatsNewText = normalizeSearchText(whatsNew.textContent);
    whatsNew.hidden = !whatsNewText.includes(q);
  }

  const shortcutsSec = modal.querySelector("#gem-welcome-section-shortcuts");
  if (shortcutsSec && q) {
    shortcutsSec.hidden = !normalizeSearchText(shortcutsSec.textContent).includes(q);
  }

  modal.querySelectorAll(".gem-welcome-toc__link").forEach((link) => {
    const id = link.getAttribute("data-gem-welcome-toc");
    if (id === "whats-new") {
      link.classList.toggle("gem-welcome-toc__link--disabled", !!(whatsNew && whatsNew.hidden));
      return;
    }
    if (id === "shortcuts") {
      link.classList.toggle("gem-welcome-toc__link--disabled", !!(shortcutsSec && shortcutsSec.hidden));
      return;
    }
    const section = modal.querySelector(`#gem-welcome-section-${id}`);
    link.classList.toggle("gem-welcome-toc__link--disabled", !!(section && section.hidden));
  });

  const empty = modal.querySelector(".gem-welcome-search-empty");
  if (empty) empty.hidden = !q || anyVisible || (whatsNew && !whatsNew.hidden) || (shortcutsSec && !shortcutsSec.hidden);
}

function bindWelcomeGuideInteractions(modal, closeModal) {
  const searchInput = modal.querySelector("#gem-welcome-search");
  if (searchInput) {
    searchInput.addEventListener("input", () => applyWelcomeSearch(modal, searchInput.value));
  }

  modal.querySelectorAll(".gem-welcome-toc__link").forEach((link) => {
    link.addEventListener("click", (e) => {
      if (link.classList.contains("gem-welcome-toc__link--disabled")) {
        e.preventDefault();
        return;
      }
      const href = link.getAttribute("href");
      const target = href && modal.querySelector(href);
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });

  modal.querySelectorAll("[data-gem-welcome-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.getAttribute("data-gem-welcome-action");
      closeModal({ persistDismiss: true });

      if (action === "palette") {
        if (typeof window.gemOpenCommandPalette === "function") window.gemOpenCommandPalette();
        else if (typeof window.gemToggleCommandPalette === "function") window.gemToggleCommandPalette();
        return;
      }
      if (action === "shortcuts") {
        if (typeof window.showGemKeyboardShortcutsModal === "function") window.showGemKeyboardShortcutsModal();
        return;
      }
      if (action === "snippets") {
        if (typeof window.gemActivateVerticalNavTab === "function" && window.gemActivateVerticalNavTab("gem-snippets-tab")) {
          return;
        }
        if (window.gemShowToast) {
          window.gemShowToast("Open an email campaign to use Gemma Snippets.", { type: "info" });
        }
      }
    });
  });

  const gotIt = modal.querySelector("#gem-welcome-modal-got-it");
  if (gotIt) {
    gotIt.addEventListener("click", () => closeModal({ persistDismiss: true }));
  }

  const settingsBtn = modal.querySelector("#gem-welcome-modal-settings");
  if (settingsBtn) {
    settingsBtn.addEventListener("click", () => {
      closeModal({ persistDismiss: true });
      if (typeof window.openGemmaSettings === "function") window.openGemmaSettings();
    });
  }

  const closeBtn = modal.querySelector(".gem-welcome-modal__close");
  if (closeBtn) {
    closeBtn.addEventListener("click", () => closeModal({ persistDismiss: true }));
  }
}

function setupModalHandlers(modal, options = {}) {
  let escapeUnsub = null;

  function closeModal(closeOpts = {}) {
    const persist = closeOpts.persistDismiss !== false && options.trackDismiss !== false;
    if (persist) persistWelcomeDismissed();

    if (typeof escapeUnsub === "function") escapeUnsub();
    escapeUnsub = null;
    if (modal && typeof window.gemLayerRelease === "function") {
      window.gemLayerRelease(modal);
    }
    if (modal && modal.parentNode) {
      modal.parentNode.removeChild(modal);
    }
  }

  bindWelcomeGuideInteractions(modal, closeModal);

  if (typeof window.gemLayerBindEscape === "function") {
    escapeUnsub = window.gemLayerBindEscape(() => closeModal({ persistDismiss: true }), {
      whileConnected: () => {
        const el = document.getElementById("gem-welcome-modal");
        return !!(el && el.isConnected);
      },
    });
  }

  modal.addEventListener("click", (event) => {
    if (event.target === modal) {
      closeModal({ persistDismiss: true });
    }
  });

  requestAnimationFrame(() => {
    const panel = modal.querySelector(".gem-welcome-modal__panel");
    const focusEl = modal.querySelector("#gem-welcome-modal-got-it") || panel;
    try {
      if (panel) panel.tabIndex = -1;
      focusEl.focus({ preventScroll: true });
    } catch (_) {
      try {
        focusEl.focus();
      } catch (_) {}
    }

    if (options.scrollToWhatsNew) {
      const block = modal.querySelector("#gem-welcome-section-whats-new");
      if (block) block.scrollIntoView({ block: "start" });
    }
  });

  return closeModal;
}

function mountWelcomeModal(options = {}) {
  const existingModal = document.getElementById("gem-welcome-modal");
  if (existingModal) existingModal.remove();

  document.body.insertAdjacentHTML("beforeend", createWelcomeModalHTML(options));

  const modal = document.getElementById("gem-welcome-modal");
  if (!modal) return;

  const emptyHint = document.createElement("p");
  emptyHint.className = "gem-welcome-search-empty";
  emptyHint.hidden = true;
  emptyHint.textContent = "No features match your search. Try another keyword.";
  const searchWrap = modal.querySelector(".gem-welcome-search-wrap");
  if (searchWrap) searchWrap.insertAdjacentElement("afterend", emptyHint);

  if (typeof window.gemLayerRaise === "function") {
    window.gemLayerRaise(modal, { tier: "modal" });
  }

  setupModalHandlers(modal, options);
}

function initializeWelcomeModal() {
  const currentVersion = getManifestVersion();
  if (!currentVersion || !chrome?.storage?.sync) return;

  chrome.storage.sync.get(
    [GEM_WELCOME_DISMISSED_VERSION_KEY, "welcomeModalShown", "extensionVersion"],
    (result) => {
      let dismissedVersion = result[GEM_WELCOME_DISMISSED_VERSION_KEY];
      if (
        dismissedVersion == null &&
        result.welcomeModalShown &&
        result.extensionVersion === currentVersion
      ) {
        dismissedVersion = currentVersion;
      }

      if (dismissedVersion === currentVersion) return;

      const isUpdate = dismissedVersion != null && dismissedVersion !== currentVersion;
      mountWelcomeModal({
        showWhatsNew: isUpdate,
        scrollToWhatsNew: isUpdate,
        trackDismiss: true,
      });
    }
  );
}

window.showWelcomeModal = function showWelcomeModalManual() {
  const currentVersion = getManifestVersion();
  const showWhatsNew = !!(GEM_WELCOME_WHATS_NEW[currentVersion]?.length);
  mountWelcomeModal({
    showWhatsNew,
    scrollToWhatsNew: false,
    trackDismiss: false,
  });
};

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeWelcomeModal);
} else {
  initializeWelcomeModal();
}
