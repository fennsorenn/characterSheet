<script lang="ts">
  import { canEditBuild, canEditPlay } from '../stores/mode.js';
  import {
    character,
    featureResourceList,
    setFeatureResourceUsed,
    itemChargeList,
    setItemChargesUsed,
    addResource,
    removeResource,
    adjustResource,
    setResourceMax
  } from '../stores/character.js';
  import type { RechargeType } from '../character/index.js';
  import NumberField from './NumberField.svelte';
  import PipTracker from './PipTracker.svelte';

  let { variant = 'full' }: { variant?: string } = $props();

  // New-resource form state.
  let name = $state('');
  let max = $state(1);
  let recharge = $state<RechargeType>('short');
  // How many come back on recharge ("1d4", "3"); blank means all.
  let amount = $state('');

  function add() {
    const trimmed = name.trim();
    if (!trimmed) return;
    const rechargeAmount = amount.trim() || undefined;
    addResource({ name: trimmed, max, used: 0, recharge, ...(rechargeAmount ? { rechargeAmount } : {}) });
    name = '';
    max = 1;
    amount = '';
  }

  const RECHARGE_LABEL: Record<RechargeType, string> = { short: 'short', long: 'long', day: 'daily' };

</script>

<!-- "DAILY · 1d4": when it recovers and, if not all at once, how much. Dice
     stay lowercase — "1D4" reads wrong. -->
{#snippet rechargeTag(when: string, amt: string | undefined)}
  {when}{#if amt}{' · '}<span class="amt">{amt}</span>{/if}
{/snippet}

<section class="block" data-variant={variant}>
  <h3>Resources</h3>

  {#if $character.resources.length === 0 && $featureResourceList.length === 0 && $itemChargeList.length === 0}
    <p class="empty">Track limited-use features — Action Surge, Channel Divinity, Rage, Ki…</p>
  {:else}
    <ul>
      {#each $featureResourceList as r (r.key)}
        <li class="auto">
          <span class="name">{r.name} <span class="owner">{r.owner}{r.scaledBy ? ` · ${r.scaledBy === 'prof' ? 'PB' : r.scaledBy.toUpperCase()}` : ''}</span></span>
          <span data-volatile="frequent">
            <PipTracker max={r.max} used={r.used} locked={!$canEditPlay} onSet={(u) => setFeatureResourceUsed(r.key, u, r.max)} />
          </span>
          <span class="max">{r.max}</span>
          <span class="tag">{r.recharge}</span>
        </li>
      {/each}
      {#each $itemChargeList as r (r.itemId)}
        <li class="auto item">
          <span class="name">{r.name} <span class="owner">charges</span></span>
          <span data-volatile="frequent">
            <PipTracker max={r.max} used={r.used} locked={!$canEditPlay} onSet={(u) => setItemChargesUsed(r.itemId, u, r.max)} />
          </span>
          <span class="max">{r.max}</span>
          <span class="tag" title={r.recharge ? undefined : 'No automatic recharge'}>{#if r.recharge}{@render rechargeTag(r.rechargeLabel ?? RECHARGE_LABEL[r.recharge], r.amount)}{:else}—{/if}</span>
        </li>
      {/each}
      {#each $character.resources as r (r.id)}
        <li>
          <span class="name">{r.name}</span>
          <span data-volatile="frequent">
            <PipTracker max={r.max} used={r.used} locked={!$canEditPlay} onSet={(u) => adjustResource(r.id, u - r.used)} />
          </span>
          <span class="max">max <NumberField value={r.max} min={0} locked={!$canEditBuild} onchange={(v) => setResourceMax(r.id, v)} /></span>
          <span class="tag">{@render rechargeTag(RECHARGE_LABEL[r.recharge] ?? r.recharge, r.rechargeAmount)}</span>
          {#if $canEditBuild}<button class="rm" aria-label="Remove" onclick={() => removeResource(r.id)}>×</button>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if $canEditBuild}
    <form class="add" onsubmit={(e) => { e.preventDefault(); add(); }}>
      <input placeholder="Feature name" bind:value={name} />
      <NumberField value={max} min={1} locked={!$canEditBuild} onchange={(v) => (max = v)} />
      <select bind:value={recharge}>
        <option value="short">short rest</option>
        <option value="long">long rest</option>
        <option value="day">new day</option>
      </select>
      <input
        class="amount"
        placeholder="regain: all"
        title="How many come back when it recharges — a number or dice like 1d4. Blank: all."
        bind:value={amount}
      />
      <button type="submit">Add</button>
    </form>
  {/if}
</section>

<style>
  .block { border: 1px solid var(--line); border-radius: 8px; padding: 0.75rem 1rem; }
  h3 { margin: 0 0 0.6rem; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .empty { color: var(--muted); font-size: 0.85rem; margin: 0; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem 0.6rem; padding: 0.3rem 0; border-bottom: 1px solid var(--line); }
  .name { flex: 1; min-width: 0; font-weight: 600; overflow-wrap: anywhere; }
  .owner { font-weight: 400; font-size: 0.68rem; color: var(--muted); text-transform: none; }
  li.auto .max { min-width: 1.5ch; text-align: right; }
  .max { font-size: 0.7rem; color: var(--muted); }
  .tag { font-size: 0.65rem; text-transform: uppercase; color: var(--muted); }
  .tag .amt { text-transform: none; }
  .rm { background: none; border: none; color: var(--muted); font-size: 1.1rem; cursor: pointer; line-height: 1; }
  .rm:hover { color: var(--accent); }
  .add { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.6rem; }
  .add input { flex: 1; min-width: 6rem; }
  .add input.amount { flex: 0 1 6.5rem; min-width: 4.5rem; }
  .add input, .add select { padding: 0.3rem 0.4rem; border: 1px solid var(--line); border-radius: 5px; background: var(--bg); color: var(--fg); }
  .add button { padding: 0.3rem 0.7rem; border: 1px solid var(--accent); background: var(--accent); color: #fff; border-radius: 5px; cursor: pointer; }
</style>
