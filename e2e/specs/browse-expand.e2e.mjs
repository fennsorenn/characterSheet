import { buildCell, assert } from '../harness.mjs';

// In Browse & Import, clicking a result row expands it to show the entry's full
// description; clicking again collapses it. Adding is still its own button.
export default async function ({ page }) {
  await buildCell(page).locator('.line.feats .choose', { hasText: 'Feat' }).click();
  await page.waitForSelector('.overlay', { timeout: 5000 });
  await page.fill('.overlay input.search', 'Alert');
  await page.waitForTimeout(350);

  const row = page.locator('.overlay .results li', { hasText: 'Alert' }).first();
  assert((await row.locator('.detail').count()) === 0, 'rows start collapsed');

  await row.locator('button.info').click();
  await page.waitForTimeout(100);
  const detail = row.locator('.detail .desc');
  assert((await detail.count()) === 1, 'clicking the row expands its description');
  const text = await detail.innerText();
  assert(/initiative/i.test(text), `description is the feat's text (got: ${text.slice(0, 80)})`);
  assert((await row.locator('.add').innerText()).includes('Add'), 'expanding does not add the entry');

  await row.locator('button.info').click();
  await page.waitForTimeout(100);
  assert((await row.locator('.detail').count()) === 0, 'clicking again collapses it');

  // Spells also get their meta lines.
  await page.locator('.overlay .cat', { hasText: 'spell' }).click();
  await page.fill('.overlay input.search', 'Fireball');
  await page.waitForTimeout(350);
  const spell = page.locator('.overlay .results li', { hasText: 'Fireball' }).first();
  await spell.locator('button.info').click();
  await page.waitForTimeout(100);
  assert((await spell.locator('.detail .dmeta', { hasText: 'Range' }).count()) === 1, 'spell shows its meta lines');
  assert(/8d6/.test(await spell.locator('.detail .desc').innerText()), 'spell shows its description');
}
