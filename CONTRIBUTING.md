# Contributing

Thanks for looking. This file covers how the plugin is put together, how to
build it, and how to run its tests. The [README](README.md) covers what it
does and how to install it.

## Layout

| Path | What lives there |
|---|---|
| `backend/` | Lua. Fetches ProtonDB, AreWeAntiCheatYet and the Steam store search, caches to disk, keeps the settings, finds Proton prefixes and tools, and declares the `[patches]` entry. |
| `frontend/` | React, running in Steam's own UI (desktop and Big Picture). The settings panel, the rating in the game's bar, the library dots and cover symbols, the library filter and collections, the Proton menu entries. |
| `webview/` | Plain TypeScript, injected into Steam's store browser views. The store panel, the list badges and the search filters. |
| `shared/` | What the other three agree on: vocabulary, translations, settings, the widget builders and the pure decision logic. |
| `tests/` | vitest for TypeScript, a luajit harness for the backend. |
| `types/` | Lua type stubs for Millennium's C modules, for editor completion. |

The main files:

| File | Job |
|---|---|
| `backend/protondb.lua` | ProtonDB summaries: per-app cache (`apps.json`) and the tier index of the whole library (`tiers.json`). |
| `backend/anticheat.lua` | The AreWeAntiCheatYet dataset, refreshed once a day. |
| `backend/names.lua` | The Steam version of a non-Steam game, by exact name (`names.json`). |
| `backend/proton.lua` | Proton prefixes and the installed compatibility tools, read from disk. |
| `backend/rpc_functions.lua` | Every function the frontend and webview can call (`---@ffi`). |
| `backend/main.lua` | Plugin entry and the `[patches]` entry for the game's stats bar. |
| `frontend/index.tsx` | Plugin entry, settings panel, and handing settings changes to every feature. |
| `frontend/library-stat.tsx` | The rating in the game's stats bar; opens the game's ProtonDB page. |
| `frontend/tier-store.ts` | One tier map for dots, covers, filter and collections, filled in batches; non-Steam aliases. |
| `frontend/library-dots.ts` | Dots in the library list and symbols on Big Picture covers. |
| `frontend/library-filter.ts` | The ProtonDB section in the library filters, its collections, and the automatic collections. |
| `frontend/proton-menu.tsx` | "Open Proton prefix" and "Compatibility tool" in the game's Manage menu. |
| `frontend/stat-host.ts` | The same stat for Steam's Vite builds (the beta), where the `[patches]` entry finds nothing to change. |
| `frontend/react-host.ts` | Rendering our elements inside Steam's UI with Steam's React contexts, so the controller reaches them. |
| `frontend/library.tsx` | Finds the client window; last-resort panel when neither the patch nor the stat host can place the stat. |
| `webview/preload.ts`, `lists.ts`, `search-filters.ts` | Store panel, list badges, search filters. |
| `shared/i18n.ts`, `shared/i18n/*.ts` | `t()`, plural forms, and one file per Steam language. |

Each of `frontend/`, `webview/` and the root has its own `tsconfig.json`; the
root one is only their shared base, and `tsconfig.check.json` covers `tests/`.
`pnpm run typecheck` runs all three.

## Building from source

Requires [Node.js](https://nodejs.org) and [pnpm](https://pnpm.io). The plugin is compiled by [starlight](https://docs.steambrew.app/plugins/), the plugin compiler of Millennium (which Redline is based on), driven by `millennium.toml`.

```sh
pnpm install

pnpm run build   # pack into a .star
pnpm run dev     # watch mode: rebuilds and hot-reloads the plugin in Steam
```

`output_path = "dist"`, so `pnpm run build` writes the packed plugin to a file named `dist` in the project folder. Copy it into Redline's `plugins` folder (`<Steam>/redline/plugins`) as `protondb-plus.star` and restart Steam. `pnpm run dev` additionally restarts the backend and reloads the Steam UI on save.

## Tests

```sh
pnpm test        # typecheck, then the TypeScript (vitest) and Lua (luajit) suites
pnpm run test:ts # TypeScript only
pnpm run test:lua
```

- The Lua suite stubs Millennium's C modules (`tests/lua/harness.lua`), so the backend's cache, failure paths, name matching and Proton tool discovery run outside Steam.
- `tests/i18n.test.ts` checks that every text key the code uses exists in every language, with the same placeholders, and that plural forms are chosen correctly. A new text needs all 22 languages in the same change.
- Badge placement is tested against markup copied from live Steam pages (`tests/badge-placement.test.ts`), because a wrong guess there fails silently: the rows are found and then quietly skipped.
- `vitest.config.ts` pins the locale to `en_US`, so number formatting does not depend on the machine running the tests.

What runs inside Steam's own UI (the stats bar, the library filter, the menus, Big Picture) is verified in the client.

## How it works

- **Backend.** Lua under `backend/` fetches from the [ProtonDB API](https://www.protondb.com) (`/api/v1/reports/summaries/<appId>.json`), the [AreWeAntiCheatYet](https://github.com/AreWeAntiCheatYet/AreWeAntiCheatYet) dataset and the Steam store search through Millennium's HTTP client, which avoids the CORS restrictions a direct fetch from Steam's pages would hit. ProtonDB and anticheat resolve independently and merge into one versioned envelope, so one being down never hides the other. Millennium's Lua `http` is synchronous and blocks the plugin thread, so every batch call is small (at most 8 apps or 4 names per call) and the frontend sends one at a time.
- **Game page.** A `[patches]` entry in `backend/main.lua` adds `LibraryProtonDBStat` (reached through `window.ProtonDBPlus`, so the patch adds no `]` that would stop other plugins' patches on the same row) to the children of Steam's own stats row in `sp.js`, so Steam renders the rating itself, in the desktop and in Big Picture. The stat is a `Focusable`, so the controller reaches it; it opens the game's ProtonDB page in the system browser on the desktop and in Steam's own browser in Big Picture. Settings reach a stat already on screen through `applyStatSettings`. Steam's Vite builds (the beta) compile that row differently and the patch finds nothing to change; there `frontend/stat-host.ts` renders the same stat in a root of ours at the start of the row (found through Steam's class map), with the row's props and contexts, and leaves alone any row the patch already reached. `frontend/library.tsx` watches for a game page only to draw a fallback panel when the patch did not apply, and stands down as soon as the stat is there. It patches no route and wraps no Steam component: wrapping the library route once made React remount the whole page on every pass.
- **Tiers for the whole library.** `frontend/tier-store.ts` reads the backend's tier index in one call at start, so every game known from an earlier session is coloured at once, then fetches what is missing: games on screen first, then the rest of the library in the background, then ratings older than a few days. Dots, cover symbols, the filter and the collections all read from it, and it only runs while one of them is switched on.
- **Library list and covers.** Rows are found by structure, not class names (which differ between Steam's webpack and Vite builds): a `role="gridcell"` cell whose React props carry the appid. A desktop row has a draggable entry and gets a dot; a Big Picture cell has none, and its cover gets the symbol in a corner.
- **Library filter.** Steam's filter class has nine filter groups; the ProtonDB selection is a tenth, checked by patching `MatchesImpl`. The section is Steam's own section component, rendered in a root of ours inside the filter area (the panel is a MobX observer whose render cannot be patched), with the React context providers above Steam's sections passed down, so the controller's focus tree includes it. Big Picture's panel has a second filter area (store tags, friends), which is skipped. The panel's class names come from Steam's class map, because the Vite client has no readable `FilterArea` on its elements. When a dynamic collection is saved, the tenth group is stripped from the copy that goes to Steam's cloud and kept in `localStorage`, then restored into the collection, so a Steam client without the plugin never sees a filter it cannot read.
- **Non-Steam games.** A shortcut's name is looked up in the Steam store search; only a result with the same simplified name is accepted. The tier store maps the shortcut's appid to that Steam appid, so every surface treats it like the Steam game.
- **Proton tools.** `backend/proton.lua` finds a game's prefix under every Steam library folder (`libraryfolders.vdf`) and lists Valve's Protons and the tools in `compatibilitytools.d` (their `compatibilitytool.vdf`), because Steam no longer hands the tool list to JavaScript. The menu entries are inserted into Steam's MenuGroup render, in the group that holds "Hide this game".
- **Store and lists.** The webview preload (`webview/preload.ts`) runs in the store's browser views, asks the backend over IPC and builds the panel as plain DOM above the purchase cards. `webview/lists.ts` decorates lists from the disk cache on first paint, with one cache-only call for the whole visible page, then fetches on demand what the user scrolls into view, one request at a time and at most 40 per page view. Rows are found by their appid attributes, or by `/app/<id>/` links where Steam's newer single-page markup has none; the badge goes into the row's first text slot, or onto the artwork's corner when there is no text.
- **Shared.** Tier and anticheat vocabulary, the widget builders, the translations and the pure decision logic (`shared/widget-model.ts`, `shared/tier-filter.ts`) live in `shared/`, so every surface describes compatibility the same way.

## Releasing

The release workflow fires on a `v*` tag: it runs both suites, packs a release
`.star` (unsigned: nothing in the toolchain signs it yet), verifies the archive
with `starlight verify`, renames it `protondb-plus-<tag>.star` and attaches it
to a GitHub release.
