import type { NamedEntry } from '../data/catalog.js';
import type { Character, InventoryItem, RechargeType, Resource } from './schema.js';

/**
 * Charges on magic items, and recharging any tracked pool.
 *
 * 5etools encodes an item's charges as structured fields — `charges` (the
 * pool size), `recharge` ("dawn", "dusk", "midnight", "restLong", "special")
 * and `rechargeAmount` ("{@dice 1d4}", or a number) — so an item in the
 * inventory can be tracked without the player re-typing it as a resource.
 * Spent charges live on the inventory row (`chargesUsed`).
 */

/** Charge data read off a catalog item. */
export interface ItemChargeInfo {
  max: number;
  /** When it recovers; null when the data gives no automatic recharge. */
  recharge: RechargeType | null;
  /** The data's own word for it ("dawn", "dusk", …), for display. */
  rechargeLabel?: string;
  /** Dice expression or number of charges regained; absent means all. */
  amount?: string;
}

/** Daily recharge words; all of them happen on a new day. */
const DAILY = new Set(['dawn', 'dusk', 'midnight']);

/** `{@dice 1d4 + 1}` → `1d4 + 1`; numbers stringified; anything else as-is. */
export function plainAmount(raw: unknown): string | undefined {
  if (raw == null || raw === '') return undefined;
  if (typeof raw === 'number') return String(raw);
  return String(raw).replace(/\{@dice\s+([^|}]+)[^}]*\}/gi, '$1').trim() || undefined;
}

/**
 * An item's charge data, or null when it has no fixed charge pool. A few items
 * roll their charge count ("{@dice 1d6 + 1}"); with no fixed max those are
 * left to a manual resource.
 */
export function itemChargeInfo(entry: NamedEntry | undefined): ItemChargeInfo | null {
  const max = entry?.charges;
  if (typeof max !== 'number' || !Number.isFinite(max) || max <= 0) return null;
  const word = typeof entry!.recharge === 'string' ? entry!.recharge.toLowerCase() : '';
  const recharge: RechargeType | null = DAILY.has(word) ? 'day' : word === 'restlong' ? 'long' : null;
  return {
    max,
    recharge,
    rechargeLabel: DAILY.has(word) ? word : recharge === 'long' ? 'long rest' : undefined,
    amount: plainAmount(entry!.rechargeAmount)
  };
}

/** A carried item's charge pool, as the sheet tracks it. */
export interface ItemChargePool extends ItemChargeInfo {
  /** The inventory row's id. */
  itemId: string;
  /** The row's display name (its label, if renamed). */
  name: string;
  used: number;
}

/** Every carried item with charges, in inventory order. */
export function itemChargePools(
  character: Character,
  getItem: (name: string, source: string) => NamedEntry | undefined
): ItemChargePool[] {
  const out: ItemChargePool[] = [];
  for (const item of character.inventory ?? []) {
    if (!item.id) continue;
    const info = itemChargeInfo(getItem(item.name, item.source));
    if (!info) continue;
    out.push({
      ...info,
      itemId: item.id,
      name: item.label || item.name,
      used: Math.min(Math.max(0, item.chargesUsed ?? 0), info.max)
    });
  }
  return out;
}

/** Rolls a dice expression and returns its total. Injected so tests are deterministic. */
export type Roll = (expr: string, label: string) => number;

/**
 * Spent uses after recharging: all of them come back when there's no amount,
 * otherwise the rolled (or flat) amount, never below zero spent. Nothing is
 * rolled for a pool that is already full.
 */
export function recharged(used: number, amount: string | undefined, label: string, roll: Roll): number {
  if (used <= 0) return 0;
  if (!amount) return 0;
  const n = /^\s*\d+\s*$/.test(amount) ? parseInt(amount, 10) : roll(amount, label);
  return Math.max(0, used - Math.max(0, n));
}

/** Which recharge kinds an event refills: a long rest also covers short. */
const REFILLS: Record<'short' | 'long' | 'day', RechargeType[]> = {
  short: ['short'],
  long: ['short', 'long'],
  day: ['day']
};

/**
 * Recharge the player's own resources and their carried items' charges for one
 * event — a short rest, a long rest, or a new day. Returns the same object when
 * nothing changed.
 */
export function rechargePools(
  character: Character,
  event: 'short' | 'long' | 'day',
  getItem: (name: string, source: string) => NamedEntry | undefined,
  roll: Roll
): Character {
  const kinds = REFILLS[event];
  let changed = false;

  const resources = (character.resources ?? []).map((r): Resource => {
    if (!kinds.includes(r.recharge) || r.used <= 0) return r;
    changed = true;
    return { ...r, used: recharged(r.used, r.rechargeAmount, `${r.name} recharge`, roll) };
  });

  const inventory = (character.inventory ?? []).map((item): InventoryItem => {
    if (!item.chargesUsed) return item;
    const info = itemChargeInfo(getItem(item.name, item.source));
    if (!info?.recharge || !kinds.includes(info.recharge)) return item;
    changed = true;
    const used = recharged(Math.min(item.chargesUsed, info.max), info.amount, `${item.label || item.name} recharge`, roll);
    return { ...item, chargesUsed: used || undefined };
  });

  return changed ? { ...character, resources, inventory } : character;
}
