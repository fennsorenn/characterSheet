import { cell, patchCharacter, assert } from '../harness.mjs';

// Prepared and favorite are independent marks on a spell: setting one never
// clears the other, and a spell saved with the old exclusive 'favorite' status
// reads as an unprepared favorite.
const stored = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('cs.char.test') || '{}').spells ?? []);

export default async function ({ page, baseUrl }) {
  await patchCharacter(page, baseUrl, {
    classes: [{ name: 'Cleric', source: 'PHB', level: 3, hitDie: 8 }],
    spells: [
      { name: 'Bless', source: 'PHB', status: 'known' },
      { name: 'Cure Wounds', source: 'PHB', status: 'favorite' }
    ]
  });
  const spells = cell(page, 'Spells');
  const row = (name) => spells.locator('li', { has: page.locator('button.name', { hasText: name }) }).first();

  // Legacy status reads as favorite, not prepared.
  const cure = row('Cure Wounds');
  assert(await cure.locator('.status.fav').evaluate((b) => b.classList.contains('on')), 'legacy favorite shows the star');
  assert(!(await cure.locator('.status.prep').evaluate((b) => b.classList.contains('on'))), 'legacy favorite is not prepared');

  // Preparing a favorite keeps it a favorite.
  await cure.locator('.status.prep').click();
  await page.waitForTimeout(200);
  let saved = (await stored(page)).find((s) => s.name === 'Cure Wounds');
  assert(saved.status === 'prepared' && saved.favorite === true, `prepare keeps favorite (got ${JSON.stringify(saved)})`);

  // Favoriting a prepared spell keeps it prepared.
  const bless = row('Bless');
  await bless.locator('.status.prep').click();
  await bless.locator('.status.fav').click();
  await page.waitForTimeout(200);
  saved = (await stored(page)).find((s) => s.name === 'Bless');
  assert(saved.status === 'prepared' && saved.favorite === true, `favorite keeps prepared (got ${JSON.stringify(saved)})`);
  assert(await bless.locator('.status.prep').evaluate((b) => b.classList.contains('on')), 'both buttons show on');
  assert(await bless.locator('.status.fav').evaluate((b) => b.classList.contains('on')), 'both buttons show on (star)');

  // Unfavoriting leaves it prepared.
  await bless.locator('.status.fav').click();
  await page.waitForTimeout(200);
  saved = (await stored(page)).find((s) => s.name === 'Bless');
  assert(saved.status === 'prepared' && !saved.favorite, `unfavorite keeps prepared (got ${JSON.stringify(saved)})`);
}
