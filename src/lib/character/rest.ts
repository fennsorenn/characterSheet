import type { Character, RestType } from './schema.js';
import { recoverHitDice } from './levelup.js';
import { resetFeatureResources } from './featureResources.js';
import { rechargePools, type Roll } from './itemCharges.js';
import type { NamedEntry } from '../data/catalog.js';

/** What recharging needs from outside: item data, and a way to roll "1d4". */
export interface RechargeContext {
  /** Catalog item lookup, for items with charges. Without it items are skipped. */
  getItem?: (name: string, source: string) => NamedEntry | undefined;
  /** Rolls a recovery amount. Without it, every pool refills completely. */
  roll?: Roll;
}

const noItems = () => undefined;
const refillAll: Roll = () => Number.MAX_SAFE_INTEGER;

/**
 * Rest utilities — pure functions returning a new character.
 *
 * Short rest: features that recharge on a short rest refill; HP and spell slots
 * are unchanged (they require hit dice / a long rest in the base rules).
 * Long rest: everything refills — all features, all spell slots, and HP to max.
 * A long rest also satisfies anything that recharges on a short rest.
 */
export function applyRest(character: Character, type: RestType, ctx: RechargeContext = {}): Character {
  const isLong = type === 'long';

  // Own resources and item charges that recover on this rest; daily ones wait
  // for a new day (see applyNewDay).
  const { resources, inventory } = rechargePools(character, type, ctx.getItem ?? noItems, ctx.roll ?? refillAll);
  const featureResourceUsed = resetFeatureResources(character.featureResourceUsed, type);

  if (!isLong) {
    // Warlock Pact Magic slots recover on a short rest.
    return { ...character, resources, inventory, featureResourceUsed, pactSlotsExpended: 0 };
  }

  return {
    ...character,
    resources,
    inventory,
    featureResourceUsed,
    spellSlots: character.spellSlots.map((s) => ({ ...s, expended: 0 })),
    pactSlotsExpended: 0,
    hp: { ...character.hp, current: character.hp.max },
    hitDice: recoverHitDice(character.hitDice)
  };
}

/**
 * A new day: everything that recharges "daily at dawn" (or dusk, or midnight)
 * recovers — the player's daily resources and their items' charges. Nothing
 * else changes; resting is a separate event.
 */
export function applyNewDay(character: Character, ctx: RechargeContext = {}): Character {
  return rechargePools(character, 'day', ctx.getItem ?? noItems, ctx.roll ?? refillAll);
}
