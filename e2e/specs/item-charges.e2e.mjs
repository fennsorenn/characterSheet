import { cell, patchCharacter, assert } from '../harness.mjs';

// An item with charges in its data (XDMG Winged Boots: 4 charges, regains 1d4
// daily at dawn) is tracked by itself — in the Resources block and on its
// inventory row. A long rest leaves dawn charges alone; "New day" rolls the
// recovery in the dice roller and gives that many back.
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cs.char.test') || '{}'));
const bootsOf = async (page) => (await stored(page)).inventory.find((i) => i.id === 'boots');

export default async function ({ page, baseUrl }) {
  await patchCharacter(page, baseUrl, {
    inventory: [{ id: 'boots', name: 'Winged Boots', source: 'XDMG', quantity: 1, equipped: true }],
    resources: []
  });

  const res = cell(page, 'Resources');
  const resRow = res.locator('li.item', { hasText: 'Winged Boots' });
  assert((await resRow.count()) === 1, 'Resources lists the boots');
  assert((await resRow.locator('.pip').count()) === 4, 'with 4 charges');
  const tag = (await resRow.locator(".tag").innerText()).replace(/\s+/g, " ").trim();
  assert(/dawn · 1d4/i.test(tag), `tagged dawn · 1d4 (got "${tag}")`);

  const invPips = cell(page, 'Inventory').locator('.charges .pip');
  assert((await invPips.count()) === 4, 'the inventory row shows the charges too');

  // Spend all four from the inventory row (clicking the first pip empties it).
  await invPips.first().click();
  await page.waitForTimeout(200);
  assert((await bootsOf(page)).chargesUsed === 4, 'spending is saved on the item');
  assert((await resRow.locator('.pip.on').count()) === 0, 'and the Resources row agrees');

  // A long rest doesn't recharge dawn items.
  await cell(page, 'Rest & Level Up').locator('button.long').click();
  await page.waitForTimeout(200);
  assert((await bootsOf(page)).chargesUsed === 4, 'long rest leaves dawn charges spent');

  // A new day rolls 1d4 and gives that many back.
  await cell(page, 'Rest & Level Up').locator('button.day').click();
  await page.waitForTimeout(300);
  const title = (await page.locator('.gtitle').first().innerText()).toLowerCase();
  assert(title.includes('winged boots recharge'), `the recovery roll shows in the dice log (got "${title}")`);
  const used = (await bootsOf(page)).chargesUsed ?? 0;
  assert(used >= 0 && used <= 3, `a new day gives back 1–4 charges (spent now ${used})`);
  assert((await resRow.locator('.pip.on').count()) === 4 - used, 'pips show the recovered charges');
}
