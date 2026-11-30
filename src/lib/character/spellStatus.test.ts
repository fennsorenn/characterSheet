import { describe, it, expect } from 'vitest';
import { spellStatus, isFavoriteSpell, type SpellRef } from './schema.js';

const spell = (extra: Partial<SpellRef>): SpellRef => ({ name: 'Bless', source: 'PHB', ...extra });

describe('spell status and favorite', () => {
  it('reads prepared and favorite independently', () => {
    const both = spell({ status: 'prepared', favorite: true });
    expect(spellStatus(both)).toBe('prepared');
    expect(isFavoriteSpell(both)).toBe(true);
    expect(isFavoriteSpell(spell({ status: 'prepared' }))).toBe(false);
  });

  it("reads the legacy 'favorite' status as known + favorite", () => {
    const legacy = spell({ status: 'favorite' });
    expect(spellStatus(legacy)).toBe('known');
    expect(isFavoriteSpell(legacy)).toBe(true);
  });

  it('lets an explicit favorite flag win over the legacy status', () => {
    expect(isFavoriteSpell(spell({ status: 'favorite', favorite: false }))).toBe(false);
  });

  it('still migrates the older prepared flag', () => {
    expect(spellStatus(spell({ prepared: true }))).toBe('prepared');
    expect(spellStatus(spell({}))).toBe('known');
  });
});
