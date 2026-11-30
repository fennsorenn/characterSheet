import { patchCharacter, assert } from '../harness.mjs';

// A character that uses content this browser lacks says so above the sheet and
// offers a one-click load — from the link the character carries, or found by
// id in the 5etools repos — and a subclass records its source so it can be
// named at all. All network traffic to the content hosts is stubbed.
const SRC = 'UATestFate';
const LINK = 'https://example.test/brew/fate.json';
const REPO = 'https://raw.githubusercontent.com/TheGiddyLimit/unearthed-arcana/master';

const brew = {
  _meta: { sources: [{ json: SRC, full: 'UA Test: Fate' }] },
  subclass: [
    {
      name: 'Fate Domain',
      shortName: 'Fate (UA)',
      source: SRC,
      className: 'Cleric',
      classSource: 'XPHB',
      subclassFeatures: []
    },
    // Same short name, another source: only the picked option can tell them apart.
    {
      name: 'Fate Domain (Alt)',
      shortName: 'Fate (UA)',
      source: 'UATestFateAlt',
      className: 'Cleric',
      classSource: 'XPHB',
      subclassFeatures: []
    }
  ]
};

const json = (body) => ({
  status: 200,
  contentType: 'application/json',
  headers: { 'access-control-allow-origin': '*' },
  body: JSON.stringify(body)
});

const cleric = (extra = {}) => ({
  classes: [{ name: 'Cleric', source: 'XPHB', level: 3, hitDie: 8, subclass: 'Fate (UA)', ...extra }]
});

const stored = (page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('cs.char.test') || '{}'));

export default async function ({ page, baseUrl }) {
  const banner = page.locator('.missing-sources');

  // 1. A subclass that isn't loaded and has no recorded source: flagged by name.
  await patchCharacter(page, baseUrl, cleric());
  await banner.waitFor({ timeout: 5000 });
  const unknown = banner.locator('li', { hasText: 'Fate (UA)' });
  assert((await unknown.count()) === 1, 'banner names the unresolved subclass');
  assert(/source unknown/i.test(await unknown.innerText()), 'and says its source is unknown');

  // 2. Source recorded, link saved on the character: one-click load from the link.
  await page.route(LINK, (route) => route.fulfill(json(brew)));
  await patchCharacter(page, baseUrl, {
    ...cleric({ subclassSource: SRC }),
    sources: [{ id: SRC, label: 'UA Test: Fate', url: LINK }]
  });
  const row = banner.locator('li', { hasText: 'UA Test: Fate' });
  await row.locator('button.load').waitFor({ timeout: 5000 });
  await row.locator('button.load').click();
  await banner.waitFor({ state: 'detached', timeout: 10000 });
  assert(true, 'loading from the saved link clears the banner');

  // 3. No link, but the source is in a 5etools repo: found by id, loaded, and
  //    its link recorded on the character for next time. Fresh context state
  //    for overlays isn't available mid-spec, so remove the overlay first.
  await page.evaluate(async (id) => {
    const { removeOverlay } = await import('/src/lib/stores/catalog.ts');
    await removeOverlay(id);
  }, SRC);
  await page.route(`${REPO}/_generated/index-sources.json`, (r) => r.fulfill(json({ [SRC]: 'collection/UA Test Fate.json' })));
  await page.route(`${REPO}/_generated/index-meta.json`, (r) => r.fulfill(json({ 'UA Test Fate.json': { n: ['UA Test: Fate'] } })));
  await page.route(`${REPO}/_generated/index-props.json`, (r) => r.fulfill(json({ subclass: { 'collection/UA Test Fate.json': 'subclass' } })));
  await page.route(`${REPO}/collection/UA%20Test%20Fate.json`, (r) => r.fulfill(json(brew)));
  await page.route('https://raw.githubusercontent.com/TheGiddyLimit/homebrew/**', (r) => r.fulfill(json({})));
  await patchCharacter(page, baseUrl, { ...cleric({ subclassSource: SRC }), sources: [] });
  const repoRow = banner.locator('li', { hasText: SRC });
  await repoRow.locator('button.load').waitFor({ timeout: 5000 });
  await repoRow.locator('button.load').click();
  await banner.waitFor({ state: 'detached', timeout: 10000 });
  await page.waitForTimeout(300);
  const linked = (await stored(page)).sources?.find((s) => s.id === SRC);
  assert(linked?.url === `${REPO}/collection/UA%20Test%20Fate.json`, `repo load records the link (got ${JSON.stringify(linked)})`);

  // 4. Opened in a browser that has the subclass loaded: its source is filled in.
  await patchCharacter(page, baseUrl, { ...cleric({ subclassSource: undefined }), sources: [] });
  await page.waitForTimeout(500);
  const cls = (await stored(page)).classes?.[0];
  assert(cls?.subclassSource === SRC, `subclass source filled in on open (got ${cls?.subclassSource})`);
  assert((await banner.count()) === 0, 'nothing flagged once the subclass resolves');

  await pickRecordsSource({ page, baseUrl });
}

// 5. Picking a subclass records the source of the exact option chosen (the
//    test brew is still loaded from step 3), even when two share a name.
async function pickRecordsSource({ page, baseUrl }) {
  await patchCharacter(page, baseUrl, { classes: [{ name: 'Cleric', source: 'XPHB', level: 3, hitDie: 8 }], sources: [] });
  const select = page.locator('.classchip select.sub').first();
  const options = await select.locator('option').evaluateAll((os) => os.map((o) => o.textContent));
  const target = options.findIndex((t) => t === 'Fate Domain (Alt)');
  assert(target > 0, 'the alt subclass is offered');
  await select.selectOption({ index: target });
  await page.waitForTimeout(300);
  const cls = (await stored(page)).classes?.[0];
  assert(
    cls?.subclass === 'Fate (UA)' && cls?.subclassSource === 'UATestFateAlt',
    `picking records the picked option's source, not the first name match (got ${JSON.stringify(cls)})`
  );
}
