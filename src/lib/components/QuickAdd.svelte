<script lang="ts">
  import { canEditBuild } from '../stores/mode.js';
  import { searchIndex, catalogState } from '../stores/catalog.js';
  import { openBrowse } from '../stores/browse.js';
  import { addInventoryItem, addSpell, addCustomFeature } from '../stores/character.js';
  import type { Category, SearchHit } from '../data/index.js';

  // A compact quick-import bar for the bottom of a specific list (Inventory /
  // Spells / Features). It searches only the relevant catalog category and can
  // also add the typed text verbatim as a custom entry, so homebrew or
  // off-catalog things go straight in without leaving the list.
  //
  // Features are the verbatim-only case: every catalog feature arrives via a
  // race, class, background or feat, so there is nothing to search here — a
  // feature typed in is by definition one of the player's own.
  type Kind = 'item' | 'spell' | 'feature';
  let { kind }: { kind: Kind } = $props();

  const CATEGORY: Record<Kind, Category | null> = { item: 'item', spell: 'spell', feature: null };
  const NOUN = { item: 'item', spell: 'spell', feature: 'feature' } as const;
  // Where "Browse…" opens the full catalogue. Features have no catalogue of
  // their own (they arrive via a race, class, background or feat), so the
  // Features list browses feats — the one feature source a player adds directly.
  const BROWSE: Record<Kind, Category> = { item: 'item', spell: 'spell', feature: 'feat' };

  let query = $state('');
  let open = $state(false);

  const hits = $derived.by((): SearchHit[] => {
    const index = $searchIndex;
    const category = CATEGORY[kind];
    if (!index || !category || !query.trim()) return [];
    return index.search(query, { categories: [category], limit: 8 });
  });

  function addRef(name: string, source: string) {
    if (kind === 'item') addInventoryItem({ name, source });
    else if (kind === 'spell') addSpell({ name, source });
    else addCustomFeature(name);
    query = '';
    open = false;
  }

  function addVerbatim() {
    const name = query.trim();
    if (!name) return;
    addRef(name, 'Custom');
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      // Enter takes the top hit, or adds verbatim when there's no match.
      if (hits.length > 0) addRef(hits[0].entry.name, hits[0].entry.source);
      else addVerbatim();
    } else if (e.key === 'Escape') {
      open = false;
    }
  }
</script>

{#if $canEditBuild}
<div class="quickadd">
  <div class="field">
    <input
      placeholder={`Quick add ${NOUN[kind]}…`}
      bind:value={query}
      onfocus={() => (open = true)}
      onkeydown={onKeydown}
    />
    {#if $catalogState.catalog}
      <button class="browse" title={`Browse all ${BROWSE[kind]}s`} onclick={() => openBrowse(BROWSE[kind])}>Browse…</button>
    {/if}
  </div>
  {#if open && query.trim()}
    <ul class="menu">
      {#each hits as hit (hit.entry.name + hit.entry.source)}
        <li>
          <button class="hit" onclick={() => addRef(hit.entry.name, hit.entry.source)}>
            <span class="name">{hit.entry.name}</span>
            <span class="src">{hit.entry.source}</span>
          </button>
        </li>
      {/each}
      <li>
        <button class="hit verbatim" onclick={addVerbatim}>
          + Add “{query.trim()}” as custom {NOUN[kind]}
        </button>
      </li>
    </ul>
  {/if}
</div>
{/if}

<style>
  .quickadd { position: relative; margin-top: 0.6rem; }
  .field { display: flex; gap: 0.35rem; }
  .quickadd input {
    flex: 1;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
    font: inherit;
    font-size: 0.82rem;
    padding: 0.35rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
  }
  .quickadd input:focus { outline: none; border-color: var(--accent); }
  .browse {
    flex: none;
    font: inherit;
    font-size: 0.78rem;
    padding: 0.3rem 0.55rem;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg);
    color: var(--fg);
    cursor: pointer;
  }
  .browse:hover { border-color: var(--accent); color: var(--accent); }
  .menu {
    list-style: none;
    margin: 0.25rem 0 0;
    padding: 0.25rem;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg);
    max-height: 15rem;
    overflow: auto;
  }
  .hit {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    width: 100%;
    text-align: left;
    font: inherit;
    font-size: 0.82rem;
    padding: 0.3rem 0.4rem;
    border: none;
    background: none;
    color: var(--fg);
    border-radius: 4px;
    cursor: pointer;
  }
  .hit:hover { background: var(--field-hover); }
  .hit .name { flex: 1; min-width: 0; }
  .hit .src { font-size: 0.68rem; text-transform: uppercase; color: var(--muted); }
  .verbatim { color: var(--accent); }
</style>
