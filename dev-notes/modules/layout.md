# src/lib/layout — blocks and templates

Status: implemented. Store wrapper: `src/lib/stores/layout.ts` (and
`stores/printLayout.ts` for the separate print layout, same `SheetLayout` type).
Rendering: `components/layout/LayoutRenderer.svelte`, `BlockControls.svelte`.

## Structure

- `types.ts` — `SheetLayout`, `BlockInstance`, `BlockMeta`, sizes, variants vs. options.
- `blocks.ts` — `BLOCK_META`: pure metadata per block type (label, variants,
  default variant/size, `options` with defaults and `offIn` per variant).
  Framework-free so layout logic is unit-testable.
- `registry.ts` — maps block keys to Svelte components. Every block component
  takes `variant` and resolved `options` (plus height/resize wiring for
  scrollable lists). The only UI-importing file here.
- `operations.ts` — pure edits: add/remove/move/reorder, variant, size, option,
  height, stack.
- `library.ts` — template library: built-ins (from code, never stored) + user
  templates; editing while a built-in is active forks it. Preferred template per
  screen category, globally or per character.
- `presets.ts` / `defaultLayout.ts` — the eight built-ins (mobile/tablet/desktop/
  ultrawide x martial/caster).
- `screen.ts` — screen-size categories; `stores/screen.ts` tracks the viewport.
- `controller.ts` — `LayoutController` indirection set by the app.

## Variants vs. options

A variant is an arrangement; an option is one line item shown or hidden per
placed block. Prefer adding an option over a new variant or block type. A layout
stores only options that differ from defaults, so changed defaults still reach
users who never set them.

## Adding a block type

1. Add metadata to `BLOCK_META` in `blocks.ts`.
2. Register the component under the same key in `registry.ts`.
3. Decide whether built-in presets should include it. Library migration in
   `stores/layout.ts` appends newly shipped blocks to existing templates that
   lack them (see `stores/layout.migration.test.ts`).
