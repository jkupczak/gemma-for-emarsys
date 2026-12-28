# Gemma for Emarsys

Chrome extension for the Emarsys email builder: mobile preview, text highlighting, custom color swatches, condensed blocks panel, and an in-app settings panel with a nav entry.

## Features

- **Gemma Settings nav entry**: Injected into `e-side-navigation`; opens the settings panel.
- **Mobile Preview**: Cloned mobile view with toggle and persisted visibility.
- **Text Highlighting**: User-configurable terms/colors (regex supported) with live updates.
- **Color Swatches**: Up to 8 custom colors injected into the TinyMCE picker.
- **Condensed Blocks Panel**: Optional compact block template list.
- **Other tweaks**: Keyboard shortcuts, textarea expand, progress clone, page title updater, toggle page elements.
- **Persistence**: Uses `chrome.storage.sync` for settings/state.

## Installation

1. Clone this repo.
2. Open `chrome://extensions/` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `extension/` folder.

## Usage

- Click **Gemma Settings** in the nav to open the settings panel.
- Configure highlighting terms/colors, mobile preview defaults, condensed blocks panel, and color swatches.
- States persist across sessions via `chrome.storage.sync`.

## Repository layout

| Path | Purpose |
|------|---------|
| [`extension/`](extension/) | Chrome extension (load this folder unpacked). |
| [`docs/`](docs/) | Developer guides (Emarsys behavior, Gemma design notes). |
| [`reference/`](reference/) | Captured editor bundles, API fixtures, and local page snapshots. |
| [`scripts/`](scripts/) | Node helpers (regression harness, draft payload tools). |
| [`assets/`](assets/) | Store listing images and icon sources (not shipped in the extension). |

## Development notes

- Messaging: settings panel listens for `{ action: "openSettings" }`; nav menu sends both direct and background-broadcast messages.
- Storage: Defaults in `background.js`; persisted in `chrome.storage.sync`.
- DOM readiness: Mutation observers ensure late-loading nav and block lists get enhancements.
- Body edits vs language switch: see [`docs/emarsys-body-persistence.md`](docs/emarsys-body-persistence.md) (why iframe/`content` edits vanish on A→B→A, and the override-hook fix).

## Regression harness

- Run `node scripts/regression-harness.js` to execute lightweight source-level regression checks.
- The harness validates key wiring/invariants (manifest injection order, Focus Layout settings wiring, event-driven waits) and runs `node --check` on edited extension scripts.

## Contributing

1. Fork → branch → commit.
2. Test via “Load unpacked” on `extension/`.
3. Open a PR.