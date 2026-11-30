<script lang="ts">
  import { sourcePlans, planFor, loadSource } from '../stores/sourceLoader.js';

  /**
   * The load control for one missing source: a button when it can be fetched
   * (from the character's saved link or a 5etools repo), otherwise a short note
   * saying why not. Shared by the sheet banner and the Content sources panel so
   * both show the same state for the same source.
   */
  let { id }: { id: string } = $props();

  const plan = $derived(planFor($sourcePlans, id));
</script>

{#if !plan || plan.state === 'checking'}
  <span class="state">Looking up…</span>
{:else if plan.state === 'loading'}
  <span class="state">Loading…</span>
{:else if plan.state === 'ready'}
  <button
    class="load"
    title={plan.via === 'link' ? `Load from ${plan.url}` : `Load “${plan.source.name}” from ${plan.repo.label}`}
    onclick={() => loadSource(id)}
  >
    Load
  </button>
{:else if plan.state === 'failed'}
  <span class="state warn" title={plan.error}>Failed</span>
  <button class="load" title={plan.error} onclick={() => loadSource(id)}>Retry</button>
{:else}
  <span class="state warn" title={plan.reason}>Not found</span>
{/if}

<style>
  .state { font-size: 0.8rem; color: var(--muted, #777); white-space: nowrap; }
  .state.warn { color: var(--warn, #c98a00); }
  .load {
    font: inherit;
    font-size: 0.78rem;
    padding: 0.15rem 0.55rem;
    border: 1px solid var(--accent);
    background: transparent;
    color: var(--accent);
    border-radius: 6px;
    cursor: pointer;
  }
  .load:hover { background: var(--accent); color: #fff; }
</style>
