# Architecture

A modular, calculation-transparent D&D 5e character sheet editor/viewer.
Svelte 5 + Vite + TypeScript SPA, served by a thin Express server that also
hosts accounts, character sync and a GM-link API. Frontend-first: works
signed-out and offline once a dataset is cached.

User-facing design notes (dock, modes, value dial, reminders, custom entries,
GM sharing) live in `README.md`; this file is the map for working on the code.

## Key decisions

- **No bundled 5e content.** The user supplies a 5etools release zip (file or
  URL) at runtime; it is parsed into a `Catalog` and cached in IndexedDB. Nothing
  copyrighted is in the repo — which is also why the e2e suite needs `E2E_DATA_ZIP`.
- **The character document is the single source of truth.** It is plain JSON
  and references catalog entries by name + source, never inlined copies. The calc
  graph is a pure function of (document, catalog), rebuilt on change.
- **Every number is explainable.** Derived values are nodes on a `CalcGraph`
  with layered typed modifiers; `explain()` returns the computation tree that the
  "explain this number" popover renders. Buffs, conditions, items and custom
  skills/attacks all land on the same graph.
- **Framework-agnostic core, Svelte at the edge.** `calc`, `data`, `character`,
  `layout` (minus `registry.ts`), `render`, `dice`, `print` are plain TS with
  unit tests; Svelte stores wrap them; components consume stores.
- **A sheet is data, not markup.** Layouts are ordered lists of sized block
  instances (variant + options); built-in templates live in code, user templates
  are persisted/synced.
- **Whole-document autosave with rev + rebase.** Server saves carry `baseRev`;
  a stale save gets 409 and the client three-way-merges its unsaved edits onto
  the server copy. The same path folds in changes arriving over SSE (e.g. from a GM).
- **Server has no catalog or calc engine.** The client saves a small derived
  `summary` alongside each character so the server/GM tool can read maxima.
- **Pull-based deploy.** A systemd timer on the host follows the `deploy`
  branch; GitHub holds no credentials to the machine.

## Modules

| Module | Status | Role |
| --- | --- | --- |
| `src/lib/data` | implemented | Dataset pipeline: zip reader, parse to `Catalog`, variant/race/monster resolution, IndexedDB cache, prerelease/homebrew overlays, search + facets. See [modules/data.md](modules/data.md). |
| `src/lib/calc` | implemented | `CalcGraph`: input/computed nodes, typed modifiers, memoised per mutation, `explain()`. |
| `src/lib/character` | implemented | Character schema (`schema.ts`) and pure rules: `buildGraph`, grants pool, equipment, spellcasting/slots, features & resources, rest/level-up, hit dice, buffs/effects, conditions, reminders, custom entries, `rebase` (3-way merge), `summary`. |
| `src/lib/layout` | implemented | Block metadata, layout operations, template library, built-in presets, screen categories; `registry.ts` maps block keys to components. See [modules/layout.md](modules/layout.md). |
| `src/lib/render` | implemented | 5etools rendering: inline `{@tag}` parser (`tags.ts`), `entries` tree to HTML (`entries.ts`), spell/item detail content (`detail.ts`), creature statblocks incl. summon parameterisation (`statblock.ts`). |
| `src/lib/stores` | implemented | Svelte stores: catalog (base + overlays composed), current character + server sync, local/account libraries and transfer, layout + print layout, mode (edit/play/read), dock, pickers, detail/tip/dial/dice UI state, session, router. |
| `src/lib/components` | implemented | Svelte UI: sheet view + block components, dock, pickers, Browse & Import, detail/floating windows, explain popover, dice roller, print view, GM link panel. |
| `src/lib/dice` | implemented | Pure dice engine with injected RNG. |
| `src/lib/print` | implemented | Print prefill/redaction levels, flat `SheetValues` snapshot, form-fillable PDF via pdf-lib. |
| `src/lib/api` | implemented | Thin fetch wrappers over the auth/character API. |
| `server/` | implemented | `api.mjs` (Connect-style middleware shared by Vite dev server and Express prod: auth, characters, templates, GM links, `/api/fetch` CORS proxy), `store.mjs` (JSON-file store, scrypt passwords), `events.mjs` (SSE fan-out), `status.mjs` (GM-readable/writable status slice). API spec: `docs/gm-link-api.md`. |
| `deploy/` | implemented | systemd timer + `update.sh`: build before swap, healthcheck, automatic rollback; data lives in bind-mounted gitignored `data/`. Docker image via `Dockerfile` / `docker-compose.yml`. See `deploy/README.md`. |
| `e2e/` | implemented | Playwright browser suite (`run.mjs`, `harness.mjs`, `specs/*.e2e.mjs`); skips without `E2E_DATA_ZIP`. `archive/` is unmaintained. See `e2e/README.md`. |
| CI (`.github/workflows/ci.yml`) | implemented | Type-check, unit tests, build; e2e only when the `E2E_DATA_ZIP` secret is set. Deploy does not wait on CI. |

## How it fits together

```
5etools zip/URL ──> data (parse, cache, overlays) ──> stores/catalog ──┐
                                                                     ├─> character/buildGraph ──> CalcGraph
character document (stores/character) ───────────────────────────────┘          │
   │  localStorage (stores/characters)                                           v
   │  or server (api/client + stores/serverSync, SSE, rev/rebase)      components (via layout registry)
   v                                                                          render/* for catalog text
server/ (store.mjs JSON file, events SSE, GM link API, status/summary)        print/* for print & PDF
```

## Features

| Feature | Status | Where |
| --- | --- | --- |
| Runtime dataset import + IndexedDB cache | implemented | `data/loader.ts`, `DataImport.svelte` |
| Prerelease/homebrew overlays from content repos | implemented | `data/overlay*.ts`, `data/repoIndex.ts`, `PrereleaseManager.svelte` |
| Browse & Import overlay (search, facets, add) | implemented | `components/import/BrowseImport.svelte` |
| Browse & Import: click a result row to expand its description | implemented | `BrowseImport.svelte`; spells/items use `render/detail.ts` `detailContent` (meta lines + HTML), other categories `renderEntriesHtml`. Spec: `e2e/specs/browse-expand.e2e.mjs` |
| Missing content-source detection + one-click load | implemented | `character/sources.ts` (refs incl. subclass via `ClassEntry.subclassSource`), `stores/sourceLoader.ts`, `MissingSourcesBanner.svelte` above the sheet, `SourceLoadButton.svelte`, `CharacterSources.svelte`. See [modules/data.md](modules/data.md#missing-content-sources). Spec: `e2e/specs/missing-sources.e2e.mjs`. Known gap: catalog subclass lookups (`features.ts`, `spellChoices.ts`, `optionalChoices.ts`, `featureResources.ts`) match class + name only and ignore `subclassSource`. |
| Explainable numbers + buff mode | implemented | `calc`, `ExplainPopover.svelte`, `stores/ui.ts` |
| Templates per screen category, block variants/options | implemented | `layout`, `stores/layout.ts` |
| Edit / Play / Read modes | implemented | `stores/mode.ts` |
| Dock, dice roller, pinned creatures, detail window | implemented | `Dock.svelte`, `DiceRoller.svelte`, `PinnedCreature.svelte`, `DetailWindow.svelte` |
| Rest / level-up, hit dice, resources, spell slots | implemented | `character/rest.ts`, `levelup.ts`, `hitDice.ts`, `featureResources.ts`, `spellSlots.ts` |
| Item charges + "New day" recharge | implemented | `character/itemCharges.ts` (pure: reads 5etools `charges` (fixed numbers only, rolled maxima skipped), `recharge` (dawn/dusk/midnight → `'day'`, restLong → `'long'`, else none), `rechargeAmount`; `rechargePools` refills player resources and item charges — long covers short, `'day'` is separate). Schema: `RechargeType = RestType \| 'day'`, `Resource.rechargeAmount?` (dice/number; absent = all), `InventoryItem.chargesUsed?` (on the row, follows it into containers). `rest.ts` `applyRest`/`applyNewDay` take `RechargeContext { getItem?, roll? }` (no `roll` = full refill); store injects catalog lookup + dice roller so recovery rolls hit the log. Decisions: long rest does NOT recharge dawn items (separate "New day" button in `RestLevelUp.svelte`); every carried item with charges is tracked, equipped or not; charges shown both in `Resources.svelte` and as pips on Inventory rows. GM link API accepts `'day'` recharge but does not expose item charges. Specs: `itemCharges.test.ts`, `e2e/specs/item-charges.e2e.mjs`. |
| Custom grants, skills, attacks, entries; reminders | implemented | `character/*`, see README |
| Accounts, server sync, device/account transfer | implemented | `server/`, `stores/serverSync.ts`, `stores/transfer.ts` |
| GM link (token API, SSE, status writes) | implemented | `server/`, `GmLinkPanel.svelte`, `docs/gm-link-api.md` |
| Print view + fillable PDF export | implemented | `print/`, `components/print/PrintView.svelte`, `stores/printLayout.ts` |
| PWA | planned | README "Planned phases" item 6; no service worker/manifest in the code yet |
| Party management | planned | README "Planned phases" item 6; no detail given |

Unclear: the README's phase list names Paged.js for print, but the code has no
Paged.js usage — print is a Svelte print view plus pdf-lib. Not known whether
Paged.js is still intended.
