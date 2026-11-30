import { cell, assert } from '../harness.mjs';

// Each quick-add field has a "Browse…" button that opens the full catalogue on
// the matching category (Features browses feats — features have no catalogue).
export default async function ({ page }) {
  for (const [block, category] of [
    ['Inventory', 'item'],
    ['Spells', 'spell'],
    ['Features & Traits', 'feat']
  ]) {
    const browse = cell(page, block).locator('.quickadd button.browse').first();
    assert((await browse.count()) === 1, `${block} has a Browse button`);
    await browse.click();
    await page.waitForSelector('.overlay', { timeout: 5000 });
    const active = (await page.locator('.overlay .cat.on').innerText()).trim().toLowerCase();
    assert(active.startsWith(category), `${block} opens the ${category} catalogue (got "${active}")`);
    await page.locator('.overlay .close').click();
    await page.waitForSelector('.overlay', { state: 'detached', timeout: 5000 });
  }
}
