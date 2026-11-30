<script lang="ts">
  import { canEditBuild, canEditPlay } from '../stores/mode.js';
  import { character, rest, newDay, spendHitDie, adjustHitDie } from '../stores/character.js';
  import { conModifier, hpGainAverage, totalHpGain } from '../character/index.js';
  import { rollParts } from '../stores/dice.js';
  import { rollTerms } from '../dice/dice.js';
  import PipTracker from './PipTracker.svelte';
  import LevelUpModal from './LevelUpModal.svelte';
  import Icon from './Icon.svelte';

  let { variant = 'full' }: { variant?: string } = $props();

  let leveling = $state(false);

  // Transient "what you just rolled" label, keyed by die size (e.g. +7).
  let rolled = $state<Record<number, number>>({});
  let rollTimers: Record<number, ReturnType<typeof setTimeout>> = {};

  // Average heal for spending one die of this size (+ CON, min 1).
  function healFor(die: number): number {
    return totalHpGain(hpGainAverage(die), conModifier($character));
  }

  // Roll one die of this size in the dice roller (so it lands in the log), heal
  // by the result (+ CON, min 1), and flash the amount.
  function rollFor(die: number): void {
    const con = conModifier($character);
    const part = rollTerms([{ count: 1, faces: die }], con, `Hit Die d${die}`, {
      modifierLabel: `CON ${con >= 0 ? '+' : '−'}${Math.abs(con)}`
    });
    const heal = Math.max(1, part.total);
    spendHitDie(die, heal);
    rollParts(`Hit Die d${die}`, [part]);
    rolled[die] = heal;
    clearTimeout(rollTimers[die]);
    rollTimers[die] = setTimeout(() => {
      delete rolled[die];
      rolled = { ...rolled };
    }, 2500);
  }
</script>

<section class="block" data-variant={variant}>
  <header class="head">
    <h3>Rest &amp; Level Up</h3>
    <span class="rests">
      <button disabled={!$canEditPlay} onclick={() => rest('short')}>Short rest</button>
      <button class="long" disabled={!$canEditPlay} onclick={() => rest('long')}>Long rest</button>
      <button
        class="day"
        disabled={!$canEditPlay}
        title="Recharge what comes back daily — e.g. item charges regained at dawn"
        onclick={newDay}
      >New day</button>
    </span>
  </header>

  <div class="dice">
    <span class="lbl">Hit Dice</span>
    {#each $character.hitDice as pool (pool.die)}
      <div class="pool" data-volatile="frequent">
        <span class="die">d{pool.die}</span>
        <PipTracker
          max={pool.max}
          used={pool.used}
          onSet={(u) => adjustHitDie(pool.die, u - pool.used)}
          locked={!$canEditPlay}
        />
        <button
          class="spend"
          disabled={!$canEditPlay || pool.used >= pool.max || $character.hp.current >= $character.hp.max}
          title="Spend a die to heal (avg)"
          onclick={() => spendHitDie(pool.die, healFor(pool.die))}
        >
          Spend → +{healFor(pool.die)}
        </button>
        <button
          class="spend roll"
          disabled={!$canEditPlay || pool.used >= pool.max || $character.hp.current >= $character.hp.max}
          title="Roll the die to heal (roll + CON)"
          onclick={() => rollFor(pool.die)}
        >
          Roll <Icon name="dice" />
        </button>
        {#if rolled[pool.die] != null}
          <span class="rolled" aria-live="polite">+{rolled[pool.die]}</span>
        {/if}
      </div>
    {/each}
  </div>

  <button class="levelup" disabled={!$canEditBuild} onclick={() => (leveling = true)}>Level Up…</button>
</section>

{#if leveling}
  <LevelUpModal onClose={() => (leveling = false)} />
{/if}

<style>
  .block { border: 1px solid var(--line); border-radius: 8px; padding: 0.75rem 1rem; }
  .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 0.5rem; }
  h3 { margin: 0; font-size: 0.9rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .rests { display: flex; flex-wrap: wrap; gap: 0.4rem; }
  .rests button { font: inherit; font-size: 0.75rem; padding: 0.2rem 0.5rem; border: 1px solid var(--line); background: var(--bg); color: var(--fg); border-radius: 5px; cursor: pointer; }
  .rests .long { border-color: var(--accent); color: var(--accent); }
  .dice { display: flex; flex-direction: column; gap: 0.35rem; }
  .lbl { font-size: 0.7rem; text-transform: uppercase; color: var(--muted); }
  .pool { display: flex; align-items: center; gap: 0.6rem; }
  .die { font-weight: 700; min-width: 2.5rem; }
  .spend {
    font: inherit; font-size: 0.75rem;
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--line);
    background: var(--bg); color: var(--fg);
    border-radius: 5px; cursor: pointer;
  }
  .spend:disabled { opacity: 0.4; cursor: not-allowed; }
  .spend.roll { border-color: var(--accent); color: var(--accent); }
  .rolled { font-size: 0.8rem; font-weight: 700; color: var(--accent); }
  .levelup {
    margin-top: 0.75rem;
    width: 100%;
    padding: 0.45rem;
    border: 1px solid var(--accent);
    background: var(--accent); color: #fff;
    border-radius: 6px; cursor: pointer;
    font: inherit; font-weight: 600;
  }
</style>
