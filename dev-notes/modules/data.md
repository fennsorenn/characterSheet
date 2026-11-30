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
   files. Overlays survive a base-dataset reload.
6. **Query**: `search.ts` (`SearchIndex`, linear scored scan: exact > prefix >
   word-boundary > substring) and `facets.ts` (OR within a facet, AND across;
   counts respect other active filters) back quick-add and Browse & Import.

## Extending

- **New category**: add it to `Category`/`CATEGORIES` in `catalog.ts`, map the
  5etools prop in `parse.ts`, and mirror the same prop → category mapping in
  `overlay.ts` (the two must match). Add facets in `facetsFor` if it should be
  browsable.
- Rendering of entries is not here — see `src/lib/render`.
