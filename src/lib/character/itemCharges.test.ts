import { describe, it, expect } from 'vitest';
import { createCharacter } from './schema.js';
import { itemChargeInfo, itemChargePools, plainAmount, recharged, rechargePools } from './itemCharges.js';
import { applyRest, applyNewDay } from './rest.js';
import type { NamedEntry } from '../data/catalog.js';

const boots: NamedEntry = {
  name: 'Winged Boots',
  source: 'XDMG',
  charges: 4,
  recharge: 'dawn',
  rechargeAmount: '{@dice 1d4}'
} as NamedEntry;
const wand: NamedEntry = { name: 'Long Wand', source: 'X', charges: 3, recharge: 'restLong' } as NamedEntry;
const odd: NamedEntry = { name: 'Odd Pick', source: 'X', charges: '{@dice 1d6 + 1}', recharge: 'dawn' } as NamedEntry;
const items: Record<string, NamedEntry> = { 'winged boots': boots, 'long wand': wand, 'odd pick': odd };
const getItem = (name: string) => items[name.toLowerCase()];

/** A roll stub that records what it was asked and returns a fixed total. */
function fixedRoll(total: number) {
  const calls: string[] = [];
  const roll = (expr: string) => {
    calls.push(expr);
    return total;
  };
  return { roll, calls };
}

const pc = () =>
  createCharacter({
    inventory: [
      { id: 'b', name: 'Winged Boots', source: 'XDMG', quantity: 1, equipped: true, chargesUsed: 4 },
      { id: 'w', name: 'Long Wand', source: 'X', quantity: 1, equipped: false, chargesUsed: 2 }
    ],
    resources: [
      { id: 'r1', name: 'Luck', max: 3, used: 3, recharge: 'long' },
      { id: 'r2', name: 'Daily Thing', max: 5, used: 5, recharge: 'day', rechargeAmount: '1d4' },
      { id: 'r3', name: 'Flat', max: 5, used: 4, recharge: 'day', rechargeAmount: '2' }
    ]
  });

describe('itemChargeInfo', () => {
  it('reads charges, the daily recharge and the dice amount', () => {
    expect(itemChargeInfo(boots)).toEqual({ max: 4, recharge: 'day', rechargeLabel: 'dawn', amount: '1d4' });
  });

  it('maps restLong to a long rest and leaves the amount out when it is "all"', () => {
    expect(itemChargeInfo(wand)).toEqual({ max: 3, recharge: 'long', rechargeLabel: 'long rest', amount: undefined });
  });

  it('has no recharge for special or missing ones, and skips rolled maxima', () => {
    expect(itemChargeInfo({ name: 'S', source: 'X', charges: 2, recharge: 'special' } as NamedEntry)?.recharge).toBeNull();
    expect(itemChargeInfo(odd)).toBeNull();
    expect(itemChargeInfo({ name: 'Plain', source: 'X' } as NamedEntry)).toBeNull();
  });

  it('strips dice tags and stringifies numbers', () => {
    expect(plainAmount('{@dice 1d6 + 4}')).toBe('1d6 + 4');
    expect(plainAmount(3)).toBe('3');
    expect(plainAmount(undefined)).toBeUndefined();
  });
});

describe('itemChargePools', () => {
  it('lists carried items with charges, with spent charges clamped to max', () => {
    const c = createCharacter({
      inventory: [
        { id: 'b', name: 'Winged Boots', source: 'XDMG', quantity: 1, equipped: false, label: 'My Boots', chargesUsed: 9 },
        { id: 'p', name: 'Rope', source: 'X', quantity: 1, equipped: false }
      ]
    });
    const pools = itemChargePools(c, getItem);
    expect(pools).toHaveLength(1);
    expect(pools[0]).toMatchObject({ itemId: 'b', name: 'My Boots', max: 4, used: 4 });
  });
});

describe('recharged', () => {
  it('refills completely without an amount, and rolls nothing for a full pool', () => {
    const { roll, calls } = fixedRoll(1);
    expect(recharged(3, undefined, 'x', roll)).toBe(0);
    expect(recharged(0, '1d4', 'x', roll)).toBe(0);
    expect(calls).toEqual([]);
  });

  it('uses a flat amount without rolling, and a rolled one otherwise, never below 0', () => {
    const { roll, calls } = fixedRoll(3);
    expect(recharged(4, '2', 'x', roll)).toBe(2);
    expect(recharged(4, '1d4', 'x', roll)).toBe(1);
    expect(recharged(2, '1d4', 'x', roll)).toBe(0);
    expect(calls).toEqual(['1d4', '1d4']);
  });
});

describe('recharge events', () => {
  it('a new day recharges daily resources and dawn items only', () => {
    const { roll } = fixedRoll(3);
    const after = applyNewDay(pc(), { getItem, roll });
    expect(after.inventory.find((i) => i.id === 'b')?.chargesUsed).toBe(1); // 4 − 3
    expect(after.inventory.find((i) => i.id === 'w')?.chargesUsed).toBe(2); // long-rest wand untouched
    expect(after.resources.map((r) => r.used)).toEqual([3, 2, 2]); // Luck untouched; 5−3; 4−2
  });

  it('a long rest recharges long-rest items but not daily ones', () => {
    const { roll } = fixedRoll(3);
    const after = applyRest(pc(), 'long', { getItem, roll });
    expect(after.inventory.find((i) => i.id === 'w')?.chargesUsed).toBeUndefined(); // all back
    expect(after.inventory.find((i) => i.id === 'b')?.chargesUsed).toBe(4); // dawn: waits for a new day
    expect(after.resources.map((r) => r.used)).toEqual([0, 5, 4]);
  });

  it('returns the same object when nothing recovers', () => {
    const c = createCharacter({});
    expect(rechargePools(c, 'day', getItem, fixedRoll(1).roll)).toBe(c);
  });
});
