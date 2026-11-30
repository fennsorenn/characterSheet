<script lang="ts">
  import {
    missingCharacterSources,
    unresolvedCharacterSubclasses
  } from '../stores/character.js';
  import {
    sourcePlans,
    planFor,
    planMissing,
    loadAllSources,
    isLoadable
  } from '../stores/sourceLoader.js';
  import { dataPanelOpen } from '../stores/ui.js';
  import SourceLoadButton from './SourceLoadButton.svelte';

  /**
   * A notice above the sheet whenever the character uses content this browser
   * doesn't have. Without it, a missing source only shows as things quietly not
   * being there — a subclass with no features, a spell with no text — and the
   * only place that named the gap was the Content sources panel in the data
   * screen.
   */

  $effect(() => planMissing($missingCharacterSources));

  const loadable = $derived(
    $missingCharacterSources.filter((s) => isLoadable(planFor($sourcePlans, s.id))).map((s) => s.id)
  );
  let loadingAll = $state(false);

  async function loadAll() {
    loadingAll = true;
    try {
      await loadAllSources(loadable);
    } finally {
      loadingAll = false;
    }
  }
</script>

{#if $missingCharacterSources.length || $unresolvedCharacterSubclasses.length}
  <aside class="missing-sources" role="status">
    <div class="head">
      <strong>This character uses content that isn’t loaded.</strong>
      {#if loadable.length > 1}
        <button class="all" onclick={loadAll} disabled={loadingAll}>
          {loadingAll ? 'Loading…' : `Load all (${loadable.length})`}
        </button>
      {/if}
    </div>
    <ul>
      {#each $missingCharacterSources as s (s.id)}
        <li>
          <span class="what">
            <span class="nm">{s.label ?? s.id}</span>
            <span class="meta">{s.id} · {s.refCount} {s.refCount === 1 ? 'reference' : 'references'}</span>
          </span>
          <SourceLoadButton id={s.id} />
        </li>
      {/each}
      {#each $unresolvedCharacterSubclasses as u (u.className + u.subclass)}
        <li>
          <span class="what">
            <span class="nm">{u.className} subclass “{u.subclass}”</span>
            <span class="meta">Source unknown — it was chosen before sources were recorded</span>
          </span>
          <button class="find" onclick={() => dataPanelOpen.set(true)}>Find source…</button>
        </li>
      {/each}
    </ul>
  </aside>
{/if}

<style>
  .missing-sources {
    margin: 0.75rem 0 1rem;
    padding: 0.6rem 0.8rem;
    border: 1px solid var(--warn, #c98a00);
    border-radius: 8px;
    font-size: 0.85rem;
  }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; }
  ul { list-style: none; margin: 0.4rem 0 0; padding: 0; display: flex; flex-direction: column; gap: 0.3rem; }
  li { display: flex; align-items: center; gap: 0.6rem; }
  .what { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .nm { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta { font-size: 0.72rem; color: var(--muted); }
  .all, .find {
    font: inherit;
    font-size: 0.78rem;
    padding: 0.15rem 0.55rem;
    border: 1px solid var(--accent);
    border-radius: 6px;
    cursor: pointer;
  }
  .all { background: var(--accent); color: #fff; }
  .all:disabled { opacity: 0.6; cursor: default; }
  .find { background: transparent; color: var(--accent); }
</style>
