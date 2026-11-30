# src/lib/data — dataset pipeline

Status: implemented. Public surface is `index.ts`; the reactive wrapper is
`src/lib/stores/catalog.ts`.

## Flow

1. **Input** (`loader.ts`): raw bytes, a picked `File`, or a URL. URLs go via the
   app's `/api/fetch` proxy (`server/api.mjs`) so cross-origin release zips are
   not blocked by CORS.
2. **Read** (`zip.ts`): fflate unpacks only the `data/` tree into a `DataReader`;
   JSON is parsed lazily. Works in browser and Node (tests run against a real release).
3. **Parse** (`parse.ts` → `catalog.ts` types): build a `Catalog` keyed by
   `Category` (`spell`, `item`, `feat`, `background`, `race`, `condition`,
   `action`, `optionalfeature`, `class`, `monster`). Entries keep their full
   5etools shape; only `name` + `source` are guaranteed.
   - `variants.ts` — expands `magicvariants.json` templates against base items.
   - `mergeRace.ts` — flattens base race + subrace into single entries ("Human (Variant)").
   - `monsterCopy.ts` — resolves bestiary `_copy` / `_mod` / `_versions`; unknown modes are skipped.
   - `spellSources.ts` — spell → class/subclass index from `gendata-spell-source-lookup.json`.
4. **Cache** (`cache.ts`): whole catalog in IndexedDB under its version key.
   Overlays share the same DB (`overlayCache.ts`); both open it at the same
   version with the same upgrade. Everything no-ops without IndexedDB.
5. **Overlays** (`overlay.ts`, `repoIndex.ts`, `compose.ts`): a loose 5etools
   JSON (prerelease/UA/homebrew) parsed into the same shape, tagged with a
   `sourceId`, and composed *on top of* the base (`composeCatalog` is pure and
   additive). `repoIndex.ts` browses a content repo via its `_generated` index
   files. Overlays survive a base-dataset reload. `findRepoSource(index, id)` looks a source id
   up in a repo index (case-insensitive id match; abbreviations deliberately not matched).
6. **Query**: `search.ts` (`SearchIndex`, linear scored scan: exact > prefix >
   word-boundary > substring) and `facets.ts` (OR within a facet, AND across;
   counts respect other active filters) back quick-add and Browse & Import.

## Missing content sources

The character references catalog entries by name + source, so a source that is
not loaded leaves dangling refs. Detection and loading:

- `character/sources.ts` (pure): `allRefs` collects the character's refs,
  including the subclass ref when `ClassEntry.subclassSource` is known.
  Enabled optional class-feature variants count too: they exist only as
  `variantChoices` keys (`variantKeyOf` in `features.ts`, lowercased
  `name|source|level`), so the source is parsed from the right (names may
  contain `|`) and read last, letting a properly cased id from another ref win
  for display. Disabled variants are ignored.
  `subclassSource` (optional, `schema.ts`) is set by the subclass picker in
  `CharacterBuild.svelte` from the exact option picked, since short names
  collide across sources (PHB/XPHB "Life"). `fillSubclassSources` backfills it
  for older documents (returns the same object when nothing changes);
  `unresolvedSubclasses` lists subclasses not in the catalog with no recorded
  source ("source unknown"); `findSubclass` is the lookup helper.
- `stores/character.ts`: `learnSources()` runs on both catalog and character
  changes — fills subclass sources, then `captureSourceLinks`. Derived store
  `unresolvedCharacterSubclasses`.
- `stores/sourceLoader.ts`: a per-source `SourcePlan` state machine
  (checking → ready via saved link | ready via repo | unavailable; loading →
  failed with retry). Resolution order: the character's saved link, then
  `REPO_PRESETS` (unearthed-arcana, homebrew) indexes, cached per session.
  API: `planMissing`, `loadSource`, `loadAllSources`, `needsPlan`,
  `isLoadable`. Repo-loaded overlays carry their file URL, so
  `captureSourceLinks` then records the link on the character.
- UI: `MissingSourcesBanner.svelte` (in `SheetView` when a catalog is loaded)
  with per-source Load, "Load all (n)" when more than one is loadable, and
  "Find source…" (opens the data panel) for unknown-source subclasses.
  `SourceLoadButton.svelte` is shared with `CharacterSources.svelte`, which
  uses the loader rather than its own download logic.
- Known gap: catalog subclass lookups in `features.ts`, `spellChoices.ts`,
  `optionalChoices.ts`, `featureResources.ts` still match class + name only.
- Non-goal (deliberate): active `conditions` are stored as bare names with no
  source, so a homebrew condition from an unloaded source is not flagged.
- Tests: `sources.test.ts`, `repoIndex.test.ts`, `sourceLoader.test.ts`;
  `e2e/specs/missing-sources.e2e.mjs` stubs the network with `page.route`.

## Extending

- **New category**: add it to `Category`/`CATEGORIES` in `catalog.ts`, map the
  5etools prop in `parse.ts`, and mirror the same prop → category mapping in
  `overlay.ts` (the two must match). Add facets in `facetsFor` if it should be
  browsable.
- Rendering of entries is not here — see `src/lib/render`.
