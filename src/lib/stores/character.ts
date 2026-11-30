import { syncHitDice } from '../character/hitDice.js';
import { ensureInventoryIds, dropItem, type DropPosition } from '../character/inventory.js';
import { writable, derived, readable, get } from 'svelte/store';
import {
  ABILITIES,
  applyRest,
  applyNewDay,
  itemChargePools,
  type ItemChargePool,
  applyAdjustment,
  adjustmentValue,
  applyLevelUp,
  asiModifiers,
  buffModifiers,
  exhaustionModifiers,
  grantNumericModifiers,
  spendHitDie as spendHitDiePure,
  ATTUNEMENT_LIMIT,
  buildGraph,
  computeEquipmentEffects,
  iconForItem,
  createCharacter,
  gatherGrants,
  spellSlotInfo,
  featureResources,
  type FeatureResource,
  type Ability,
  type Buff,
  type CatalogRef,
  type Character,
  type CustomGrant,
  type NewCustomGrant,
  type CustomSkill,
  type CustomAttack,
  type GrantPool,
  type LevelUpPlan,
  type NoteDoc,
  type NoteFolder,
  type NoteNode,
  isNoteFolder,
  type ProficiencyLevel,
  type Resource,
  type Reminder,
  type RestType,
  type Skill,
  type SpellStatus,
  spellStatus,
  isFavoriteSpell,
  uniqueCustomFeatureName,
  featureMetaKey,
  CUSTOM_SOURCE,
  addReminder as addReminderPure,
  updateReminder as updateReminderPure,
  setReminderDetail as setReminderDetailPure,
  removeReminder as removeReminderPure,
  moveReminder as moveReminderPure,
  castingAbility as resolveCastingAbility
} from '../character/index.js';
import {
  referencedSources,
  setSourceLink,
  removeSourceLink,
  linkFor,
  sourceKey,
  sourceStatuses,
  fillSubclassSources,
  unresolvedSubclasses
} from '../character/sources.js';
import type { SourceLink, Coin } from '../character/schema.js';
import { currencyOf } from '../character/schema.js';
import {
  classifyAbility,
  classifyAc,
  type FleetingContribution,
  type AcContribution,
  type OverrideKind
} from '../character/overrides.js';
import { catalogLookup, catalogState, loadedSources } from './catalog.js';
import { rollExpr } from './dice.js';
import { loadLocal, saveLocal } from './characters.js';
import { apiGetCharacter, apiPutCharacter, characterEventsUrl } from '../api/client.js';
import { createServerSync, type ServerSync } from './serverSync.js';
import { computeSummary, type CharacterSummary } from '../character/summary.js';

const EMPTY_POOL: GrantPool = { numeric: [], sets: [], choices: [] };

/**
 * Reactive character document + its derived calc graph.
 *
 * The graph is `derived` from the character, so any edit transparently rebuilds
 * every dependent number (and its explanation). Edits are small helpers that
 * produce a new document object — keeping the door open for undo/redo later.
 * The document is mirrored to localStorage so a refresh keeps your character.
 */

const store = writable<Character>(createCharacter());

/**
 * Where the active character is persisted: a local (localStorage) library entry
 * or a logged-in user's server record. Set via openLocalCharacter /
 * openUserCharacter; edits then autosave to that source.
 */
export type CharacterRef = { scope: 'local' | 'user'; slug: string } | null;
let activeRef: CharacterRef = null;
/** The open character's source, for UI that only applies to one kind (sharing with a GM). */
export const activeCharacter = writable<CharacterRef>(null);

/** Identifies this tab to the server, so its own saves aren't echoed back to it. */
const clientId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random());

/** The server-side character's autosave + live updates; null for local ones. */
let remote: { sync: ServerSync; detach: () => void } | null = null;

store.subscribe((c) => {
  if (!activeRef) return;
  if (activeRef.scope === 'local') {
    saveLocal(activeRef.slug, c.name, c);
  } else {
    remote?.sync.schedule();
  }
});

/** The shape the sheet holds a document in, whether loaded or pushed by the server. */
function normalizeDoc(doc: Partial<Character> | null): Character {
  // Characters saved before hit dice followed the classes carry stale pools;
  // reconcile on load rather than waiting for the first unrelated edit.
  return ensureInventoryIds(syncHitDice(createCharacter(doc ?? {})));
}

/** Load a character into the editor and bind autosave to a source. */
function setActive(ref: CharacterRef, doc: Character | null) {
  stopRemote();
  activeRef = null; // suppress the save triggered by loading
  store.set(normalizeDoc(doc));
  activeRef = ref;
  activeCharacter.set(ref);
}

/**
 * Bind autosave for a server-side character: saves name the `rev` they build
 * on and rebase on conflict, and the sheet's event stream folds in what a GM
 * (or another device) changed as soon as it lands. See serverSync.ts.
 */
function startRemote(slug: string, rev: number, summary: unknown) {
  let frozen: { doc: Character; summary: CharacterSummary | undefined } | null = null;
  const sync = createServerSync({
    doc: get(store),
    rev,
    summary,
    put: async ({ doc, baseRev, summary }) => {
      const r = await apiPutCharacter(slug, doc.name, doc, { baseRev, summary, clientId });
      if (r.conflict && r.doc && typeof r.rev === 'number') return { conflict: true, rev: r.rev, doc: r.doc };
      if (!r.error && typeof r.rev === 'number') return { ok: true, rev: r.rev };
      return { error: r.error ?? 'Save failed.' };
    },
    // Once detached the store may already hold another character, so a save
    // still owed to this one works from a snapshot taken at detach time.
    read: () => frozen?.doc ?? get(store),
    write: (doc) => {
      if (!frozen) store.set(doc);
    },
    summarize: () => (frozen ? frozen.summary : get(characterSummary)),
    normalize: normalizeDoc
  });

  // A new summary (the dataset finished loading, a GM's exhaustion changed the
  // saves) is worth saving on its own; the sync skips it when nothing moved.
  const unsubSummary = characterSummary.subscribe(() => sync.schedule());

  let events: EventSource | null = null;
  if (typeof EventSource !== 'undefined') {
    events = new EventSource(characterEventsUrl(slug, clientId));
    events.addEventListener('change', (e) => {
      const d = JSON.parse((e as MessageEvent).data);
      sync.applyRemote(d.rev, d.doc);
    });
    // On (re)connect: catch up on anything written while the stream was down.
    events.addEventListener('ready', async (e) => {
      const { rev: serverRev } = JSON.parse((e as MessageEvent).data);
      if (serverRev <= sync.rev) return;
      const r = await apiGetCharacter(slug).catch(() => null);
      if (r?.doc && typeof r.rev === 'number') sync.applyRemote(r.rev, r.doc);
    });
    events.addEventListener('deleted', () => events?.close());
  }

  remote = {
    sync,
    detach() {
      frozen = { doc: get(store), summary: get(characterSummary) };
      unsubSummary();
      events?.close();
      void sync.flush().finally(() => sync.stop());
    }
  };
}

function stopRemote() {
  remote?.detach();
  remote = null;
}

export function openLocalCharacter(slug: string): boolean {
  const doc = loadLocal(slug);
  setActive({ scope: 'local', slug }, doc);
  return !!doc;
}
export async function openUserCharacter(slug: string): Promise<boolean> {
  const res = await apiGetCharacter(slug).catch(() => ({ doc: undefined, rev: undefined, summary: undefined }));
  setActive({ scope: 'user', slug }, res.doc ?? null);
  if (res.doc) startRemote(slug, res.rev ?? 0, res.summary ?? undefined);
  return !!res.doc;
}
/** Stop autosaving (e.g. when leaving a sheet for an overview). */
export function detachCharacter() {
  stopRemote();
  activeRef = null;
  activeCharacter.set(null);
}

/**
 * The live calc graph; recomputed when the character *or* the catalog changes,
 * so equipping a catalog item updates derived numbers (and their explanations).
 */
/** The unified feature-grant pool (proficiencies, resistances, ability bonuses, …). */
export const grantPool = derived([store, catalogState], ([$c, $cat]) =>
  $cat.catalog ? gatherGrants($c, $cat.catalog) : EMPTY_POOL
);

/**
 * The ability the character casts with — from its class unless the document
 * names one. A cleric says "Cleric", not "wisdom", so without this the spell
 * save DC and attack bonus have nothing to be built from.
 */
export const castingAbility = derived([store, catalogState], ([$c, $cat]) =>
  resolveCastingAbility($c, $cat.catalog)
);

export const graph = derived(
  [store, catalogLookup, grantPool, castingAbility],
  ([$c, $lookup, $grants, $casting]) => buildGraph($c, $lookup, $grants, $casting)
);

/**
 * Caster context for resolving summon-creature statblocks (Summon Celestial, …):
 * the live spell attack bonus / save DC / proficiency and the character's class
 * levels. Fed to `buildStatblock` so a summon's AC/HP/attacks fill in correctly.
 */
export const casterSummonParams = derived([store, graph], ([$c, $g]) => ({
  spellAttack: $g.has('spell.attack') ? $g.get('spell.attack') : undefined,
  spellDc: $g.has('spell.dc') ? $g.get('spell.dc') : undefined,
  profBonus: $g.has('prof.bonus') ? $g.get('prof.bonus') : undefined,
  classLevels: Object.fromEntries($c.classes.map((cl) => [cl.name.toLowerCase(), cl.level]))
}));

/** Spell slots computed from class levels (multiclass table + Warlock pact). */
export const computedSlots = derived([store, catalogState], ([$c, $cat]) =>
  $cat.catalog ? spellSlotInfo($c, $cat.catalog) : { slots: [0, 0, 0, 0, 0, 0, 0, 0, 0], pact: null }
);

/** Implicit class/subclass resource pools (Channel Divinity, Rage, …) with uses. */
export const featureResourceList = derived([store, catalogState, graph], ([$c, $cat, $g]) =>
  (
    $cat.catalog
      ? featureResources(
          $c,
          $cat.catalog,
          (a) => ($g.has(`ability.${a}.mod`) ? $g.get(`ability.${a}.mod`) : 0),
          $g.has('prof.bonus') ? $g.get('prof.bonus') : 2
        )
      : []
  ).map((r): FeatureResource & { used: number } => ({ ...r, used: Math.min($c.featureResourceUsed[r.key] ?? 0, r.max) }))
);

/**
 * The GM-facing digest saved alongside a server-side character (see
 * character/summary.ts). Undefined until a dataset is loaded: without the
 * catalog the graph is missing class features and armor, and a summary built
 * from it would be wrong rather than stale.
 */
export const characterSummary = derived(
  [store, graph, grantPool, computedSlots, featureResourceList, catalogState],
  ([$c, $g, $grants, $slots, $fr, $cat]): CharacterSummary | undefined =>
    $cat.catalog ? computeSummary({ character: $c, graph: $g, grants: $grants, slots: $slots, featureResources: $fr }) : undefined
);

/** Charge pools of carried items (wands, staffs, Winged Boots, …). */
export const itemChargeList = derived([store, catalogLookup], ([$c, $lookup]): ItemChargePool[] =>
  itemChargePools($c, (name, source) => $lookup.getItem(name, source))
);

/** Set an item's spent charges (clamped to [0, max]). */
export function setItemChargesUsed(itemId: string, used: number, max: number) {
  update((c) => ({
    ...c,
    inventory: c.inventory.map((it) =>
      it.id === itemId ? { ...it, chargesUsed: Math.min(Math.max(0, used), max) || undefined } : it
    )
  }));
}

/** Set spent uses of an implicit feature resource (clamped to [0, max]). */
export function setFeatureResourceUsed(key: string, used: number, max: number) {
  update((c) => {
    const featureResourceUsed = { ...c.featureResourceUsed };
    const v = Math.min(Math.max(0, used), max);
    if (v === 0) delete featureResourceUsed[key];
    else featureResourceUsed[key] = v;
    return { ...c, featureResourceUsed };
  });
}

/**
 * Per-ability score override, shown ONLY when a FLEETING effect (equipment or a
 * buff) contributes. Persistent build changes (ASIs, feat/racial ability grants)
 * do NOT produce an override — they read as the character's own score, surfaced
 * via `persistentEffective` on {@link abilityScores} instead.
 *
 * `kind` picks the badge flavour: 'buff' → coloured (green up / red down),
 * 'equipment' → neutral grey badge with normal-colour text.
 */
export interface AbilityOverride {
  /** The raw editable base score (the field shown underneath). */
  base: number;
  /** The full effective score (base + persistent + fleeting) — what we display. */
  effective: number;
  source: string;
  icon: string;
  /** Signed delta of the FLEETING part (drives green/red for buffs). */
  delta: number;
  kind: 'buff' | 'equipment';
}

/** The persistent ("character build") effective score per ability — base + ASI/grants. */
export const abilityScores = derived([store, catalogLookup, grantPool], ([$c, $lookup, $grants]) => {
  void $lookup; // keep deps aligned with the override store below
  const out = {} as Record<Ability, number>;
  const persistent = persistentAbilityDeltas($c, $grants);
  for (const a of ABILITIES) out[a] = $c.abilities[a] + persistent[a];
  return out;
});

/** Summed PERSISTENT ability deltas (ASIs + ability-targeting grant numerics). */
function persistentAbilityDeltas($c: Character, $grants: GrantPool): Record<Ability, number> {
  const out = {} as Record<Ability, number>;
  for (const a of ABILITIES) out[a] = 0;
  const add = (target: string, value: number) => {
    for (const a of ABILITIES) if (target === `ability.${a}.score`) out[a] += value;
  };
  for (const m of asiModifiers($c)) add(m.target, m.value);
  for (const m of grantNumericModifiers($grants)) add(m.target, m.value);
  return out;
}

/**
 * An ability emits an override ONLY when a fleeting effect contributes — i.e. the
 * full effective score differs from the persistent (build) score. The badge icon
 * is the item's slot icon for an equipment set, else a generic boost icon, and
 * the tooltip lists the contributing fleeting sources.
 */
export const abilityOverrides = derived([store, catalogLookup, grantPool], ([$c, $lookup, $grants]) => {
  const equip = computeEquipmentEffects($c, $lookup);
  const persistent = persistentAbilityDeltas($c, $grants);
  // Fleeting modifiers: equipment item bonuses + active buffs + exhaustion.
  const fleetingMods = [...buffModifiers($c), ...exhaustionModifiers($c)].map((m) => ({
    ...m,
    kind: 'buff' as const
  }));
  const equipMods = equip.modifiers.map((m) => ({ ...m, kind: 'equipment' as const }));
  const out = {} as Partial<Record<Ability, AbilityOverride>>;

  for (const a of ABILITIES) {
    const base = $c.abilities[a];
    const node = `ability.${a}.score`;
    const fleeting: FleetingContribution[] = [];
    for (const m of [...equipMods, ...fleetingMods]) {
      if (m.target === node) fleeting.push({ value: m.value, kind: m.kind });
    }
    const set = equip.abilitySets[a];
    const c = classifyAbility(base, persistent[a], fleeting, set?.value);
    if (c.kind === 'none') continue;

    const sources = new Set<string>();
    if (set && c.fleetingEffective === set.value) sources.add(set.source);
    for (const m of [...equipMods, ...fleetingMods]) if (m.target === node) sources.add(m.source);
    // Icon: a set item's slot icon, else the slot icon of the contributing
    // equipment item (e.g. Belt of Dwarvenkind → waist), else a generic boost.
    const equipSource = equipMods.find((m) => m.target === node)?.source;
    const icon =
      c.kind !== 'equipment'
        ? 'advantage'
        : set
          ? set.icon
          : equipSource
            ? iconForItem({ name: equipSource })
            : 'shield';
    out[a] = {
      base,
      effective: c.fleetingEffective,
      delta: c.fleetingEffective - c.persistentEffective,
      source: [...sources].join(', ') || 'Effect',
      icon,
      kind: c.kind
    };
  }
  return out;
});

/** Armor-Class override: a badge for shield/equipment (grey) or a buff (green). */
export interface AcOverride {
  /** Full effective AC, shown in place of the plain value when badged. */
  effective: number;
  source: string;
  icon: string;
  delta: number;
  kind: 'buff' | 'equipment';
}

export const acOverride = derived([store, catalogLookup, grantPool, graph], ([$c, $lookup, $grants, $g]) => {
  void $grants;
  if (!$g.has('ac')) return undefined;
  const equip = computeEquipmentEffects($c, $lookup);
  const equipAcSources = new Set(equip.modifiers.filter((m) => m.target === 'ac').map((m) => m.source));
  // baseEffective = AC from armor + dex, before any layered modifier.
  const explain = $g.explain('ac');
  const applied = explain.modifiers.filter((m) => m.applied);
  const baseEffective = explain.value - applied.reduce((s, m) => s + m.value, 0);

  const contributions: AcContribution[] = [];
  const sources = new Set<string>();
  let icon = 'shield';
  for (const m of applied) {
    const isEquipment = equipAcSources.has(m.source);
    contributions.push({ value: m.value, kind: isEquipment ? 'equipment' : 'buff' });
    sources.add(m.source);
  }
  const c = classifyAc(baseEffective, contributions);
  if (c.kind === 'none') return undefined;
  if (c.kind === 'buff') icon = 'advantage';
  return {
    effective: c.effective,
    delta: c.effective - c.baseEffective,
    source: [...sources].join(', ') || 'Effect',
    icon,
    kind: c.kind
  } satisfies AcOverride;
});

export type { OverrideKind };

/**
 * This character's content sources, each marked loaded or missing, with the
 * download link the document carries when it has one. Drives the sources panel.
 */
export const characterSources = derived([store, loadedSources], ([$c, $loaded]) =>
  sourceStatuses($c, $loaded)
);

/** Just the sources the catalog cannot currently resolve. */
export const missingCharacterSources = derived(characterSources, ($s) =>
  $s.filter((x) => !x.loaded)
);

/**
 * Chosen subclasses that aren't loaded and whose source was never recorded —
 * missing content the sources list can't name. Empty while no catalog is
 * loaded: without one, nothing is resolvable and everything would be flagged.
 */
export const unresolvedCharacterSubclasses = derived([store, catalogState], ([$c, $cat]) =>
  $cat.catalog ? unresolvedSubclasses($c, $cat.catalog.classData.subclass) : []
);

/**
 * Learn what the document can't say for itself, as a side effect of normal
 * use: the source of each chosen subclass the catalog can resolve, then the
 * download link of every referenced source that arrived from a URL. Runs when
 * the catalog changes *and* when the character does, so a character opened in
 * a browser that already has its sources gets them recorded on open. Both
 * steps are guarded no-ops when there is nothing new, so an edit that teaches
 * us nothing writes nothing.
 */
function learnSources() {
  const cat = get(catalogState);
  if (!cat.catalog) return;
  const subclasses = cat.catalog.classData.subclass;
  if (fillSubclassSources(get(store), subclasses) !== get(store)) {
    update((c) => fillSubclassSources(c, subclasses));
  }
  captureSourceLinks(cat.overlays);
}
catalogState.subscribe(learnSources);
store.subscribe(learnSources);

export const character = { subscribe: store.subscribe };

/**
 * This character's preferred layout template per screen-size category. Emits
 * only when the preferences themselves change, so subscribers aren't woken by
 * every unrelated edit to the document.
 */
export const characterLayoutPrefs = readable<Record<string, string>>({}, (set) => {
  let last = '';
  return store.subscribe((c) => {
    const prefs = c.layoutPrefs ?? {};
    const key = JSON.stringify(prefs);
    if (key === last) return;
    last = key;
    set(prefs);
  });
});

/** Designate (or clear, with undefined) this character's template for a category. */
export function setCharacterLayoutPref(category: string, id: string | undefined) {
  update((c) => {
    const layoutPrefs = { ...c.layoutPrefs };
    if (id) layoutPrefs[category] = id;
    else delete layoutPrefs[category];
    return { ...c, layoutPrefs: Object.keys(layoutPrefs).length ? layoutPrefs : undefined };
  });
}

// --- Reminders (short notes pinned to a row or block on the sheet) ---

/** Pin a reminder at an anchor. Blank text is ignored. */
/**
 * Record where one of this character's content sources can be downloaded.
 *
 * Stored on the document rather than in a user-level registry so it travels
 * with the character — to another device, another browser, or a local copy —
 * which is the case the feature exists for.
 */
/**
 * Set one coin denomination. Clamped at zero and rounded, since a purse holds a
 * whole number of coins and a negative one is always a typo.
 */
/**
 * Move an inventory row onto another (making that one a container), or out to
 * the top level with `null`. The rules live in `dropItem` so they can be tested
 * without a DOM.
 */
export function dropInventoryItem(
  fromIndex: number,
  ontoIndex: number | null,
  position: DropPosition = 'inside'
) {
  update((c) => dropItem(c, fromIndex, ontoIndex, position));
}

/** Expand or collapse one container, persisting the choice. */
export function toggleContainer(id: string) {
  update((c) => {
    const collapsed = c.containersCollapsed ?? [];
    const next = collapsed.includes(id)
      ? collapsed.filter((x) => x !== id)
      : [...collapsed, id];
    return { ...c, containersCollapsed: next };
  });
}

export function setCoin(coin: Coin, value: number) {
  update((c) => ({
    ...c,
    currency: { ...currencyOf(c), [coin]: Math.max(0, Math.round(value || 0)) }
  }));
}

export function recordSourceLink(link: SourceLink) {
  update((c) => setSourceLink(c, link));
}

/** Forget a stored download link (the source itself is untouched). */
export function forgetSourceLink(id: string) {
  update((c) => removeSourceLink(c, id));
}

/**
 * Record links for every source this character uses that is currently loaded
 * from a known URL and not already recorded.
 *
 * Called after a catalog change so the document learns its own dependencies as
 * a side effect of normal use: load the Obojima brew once, and the character
 * that references it carries the link from then on. Only adds — an existing
 * link is left alone, since the player may have corrected it by hand.
 */
export function captureSourceLinks(overlays: { sourceId: string; label: string; url?: string }[]) {
  const current = get(store);
  const needed = new Set(referencedSources(current).map(sourceKey));
  const additions = overlays.filter(
    (o) => o.url && needed.has(sourceKey(o.sourceId)) && !linkFor(current, o.sourceId)
  );
  // Bail before touching the store: `update` notifies the autosave subscriber
  // unconditionally, so a no-op capture would PUT the character to the server
  // on every catalog change.
  if (additions.length === 0) return;
  update((c) => {
    let next = c;
    for (const o of additions) {
      next = setSourceLink(next, { id: o.sourceId, label: o.label, url: o.url! });
    }
    return next;
  });
}

export function addReminder(anchor: string, text: string) {
  update((c) => withReminders(c, addReminderPure(c.reminders, anchor, text, crypto.randomUUID())));
}

/** Edit a reminder's text; blanking it deletes the reminder. */
export function setReminderText(id: string, text: string) {
  update((c) => withReminders(c, updateReminderPure(c.reminders, id, text)));
}

/** Set the longer explanation behind a reminder; blank text clears it. */
export function setReminderDetail(id: string, detail: string) {
  update((c) => withReminders(c, setReminderDetailPure(c.reminders, id, detail)));
}

export function removeReminder(id: string) {
  update((c) => withReminders(c, removeReminderPure(c.reminders, id)));
}

/** Reorder a reminder among the others pinned at the same anchor. */
export function moveReminder(id: string, dir: -1 | 1) {
  update((c) => withReminders(c, moveReminderPure(c.reminders, id, dir)));
}

/** Drop the field entirely when the last reminder goes, keeping documents lean. */
function withReminders(c: Character, reminders: Reminder[]): Character {
  return { ...c, reminders: reminders.length ? reminders : undefined };
}

/** Replace this character's template preferences wholesale (empty clears them). */
export function setCharacterLayoutPrefs(prefs: Record<string, string>) {
  update((c) => ({ ...c, layoutPrefs: Object.keys(prefs).length ? { ...prefs } : undefined }));
}

function update(fn: (c: Character) => Character) {
  // Hit dice follow the classes, so they are reconciled on every write
  // rather than by each action that can change a class. `syncHitDice`
  // returns the same object when nothing needs changing, so this costs
  // nothing on unrelated edits.
  store.update((c) => syncHitDice(fn(c)));
}

export function setAbilityScore(ability: Ability, score: number) {
  update((c) => ({ ...c, abilities: { ...c.abilities, [ability]: score } }));
}

export function setClassLevel(index: number, level: number) {
  update((c) => {
    const classes = c.classes.map((cl, i) =>
      i === index ? { ...cl, level: Math.max(1, level) } : cl
    );
    return { ...c, classes };
  });
}

/** Add a class from the catalog (multiclass), with its hit die. Deduped by name+source. */
export function addClass(entry: { name: string; source: string; hitDie?: number }) {
  update((c) =>
    c.classes.some((cl) => cl.name === entry.name && cl.source === entry.source)
      ? c
      : {
          ...c,
          classes: [...c.classes, { name: entry.name, source: entry.source, level: 1, hitDie: entry.hitDie }]
        }
  );
}

/** Remove a class entry (and its subclass) by index. */
export function removeClass(index: number) {
  update((c) => ({ ...c, classes: c.classes.filter((_, i) => i !== index) }));
}

export function setName(name: string) {
  update((c) => ({ ...c, name }));
}

// --- Race / background / feats / subclass ---

export function setRace(race: CatalogRef | undefined) {
  update((c) => ({ ...c, race }));
}
export function setBackground(background: CatalogRef | undefined) {
  update((c) => ({ ...c, background }));
}
export function addFeat(feat: CatalogRef) {
  update((c) =>
    c.feats.some((f) => f.name === feat.name && f.source === feat.source)
      ? c
      : { ...c, feats: [...c.feats, feat] }
  );
}
export function removeFeat(index: number) {
  update((c) => ({ ...c, feats: c.feats.filter((_, n) => n !== index) }));
}
/** Choose (or clear) a class's subclass, recording which source it came from. */
export function setSubclass(classIndex: number, subclass: string | undefined, source?: string) {
  update((c) => ({
    ...c,
    classes: c.classes.map((cl, i) =>
      i === classIndex ? { ...cl, subclass, subclassSource: subclass ? source : undefined } : cl
    )
  }));
}

/** Set or clear a "choose a spell" feature pick, keyed by its choice slot. */
export function setSpellChoice(key: string, spell: CatalogRef | undefined) {
  update((c) => {
    const spellChoices = { ...c.spellChoices };
    if (spell) spellChoices[key] = spell;
    else delete spellChoices[key];
    return { ...c, spellChoices };
  });
}

/** Set or clear the ability increases for an ASI feature. */
export function setAbilityChoice(key: string, increases: Partial<Record<Ability, number>> | undefined) {
  update((c) => {
    const abilityChoices = { ...c.abilityChoices };
    if (increases && Object.keys(increases).length > 0) abilityChoices[key] = increases;
    else delete abilityChoices[key];
    return { ...c, abilityChoices };
  });
}

/** Pick the option for a multi-block feature (e.g. Magic Initiate's class). */
export function setFeatureOption(key: string, value: string | undefined) {
  update((c) => {
    const featureOptions = { ...c.featureOptions };
    if (value) featureOptions[key] = value;
    else delete featureOptions[key];
    return { ...c, featureOptions };
  });
}

/** Set or clear the picked members for a set-valued grant choose block. */
export function setGrantChoice(key: string, members: string[]) {
  update((c) => {
    const grantChoices = { ...c.grantChoices };
    if (members.length) grantChoices[key] = members;
    else delete grantChoices[key];
    return { ...c, grantChoices };
  });
}

/** Set or clear the feat taken in an ASI-or-feat slot. */
export function setFeatChoice(key: string, ref: CatalogRef | undefined) {
  update((c) => {
    const featChoices = { ...c.featChoices };
    if (ref) featChoices[key] = ref;
    else delete featChoices[key];
    return { ...c, featChoices };
  });
}

/** Set or clear a picked optional feature (maneuver, invocation, …) for a slot. */
export function setOptionalChoice(key: string, ref: CatalogRef | undefined) {
  update((c) => {
    const optionalChoices = { ...c.optionalChoices };
    if (ref) optionalChoices[key] = ref;
    else delete optionalChoices[key];
    return { ...c, optionalChoices };
  });
}

// --- Feature meta: hidden / custom tags (keyed by `name|source`) ---

function mergeMeta(c: Character, key: string, patch: Partial<Character['featureMeta'][string]>): Character {
  const featureMeta = { ...c.featureMeta, [key]: { ...c.featureMeta[key], ...patch } };
  // Drop empty meta entries, and any field that was cleared.
  const m = featureMeta[key];
  if (m.description === undefined) delete m.description;
  if (!m.hidden && !m.description && (!m.tags || m.tags.length === 0)) delete featureMeta[key];
  return { ...c, featureMeta };
}

export function setFeatureHidden(key: string, hidden: boolean) {
  update((c) => mergeMeta(c, key, { hidden }));
}

/**
 * Set (or clear, when blank) the player's own description of a feature. Shown
 * in place of the catalog text when the feature is expanded — and the only text
 * a custom feature has.
 */
export function setFeatureDescription(key: string, description: string) {
  update((c) => mergeMeta(c, key, { description: description.trim() || undefined }));
}

/** Add a feature the player wrote themselves, under a name no other one uses. */
export function addCustomFeature(name: string) {
  update((c) => ({
    ...c,
    customFeatures: [
      ...(c.customFeatures ?? []),
      { id: crypto.randomUUID(), name: uniqueCustomFeatureName(c, name) }
    ]
  }));
}

/**
 * Movement, senses and proficiencies added by hand. They join the same grant
 * pool a race feeds, so nothing downstream has to know they were typed.
 */
export function addCustomGrant(grant: NewCustomGrant) {
  update((c) => ({
    ...c,
    customGrants: [...(c.customGrants ?? []), { ...grant, id: crypto.randomUUID() } as CustomGrant]
  }));
}

export function removeCustomGrant(id: string) {
  update((c) => ({ ...c, customGrants: (c.customGrants ?? []).filter((g) => g.id !== id) }));
}

/** A skill the game doesn't have — it names its own ability and tier. */
export function addCustomSkill(name: string, ability: Ability = 'int') {
  const trimmed = name.trim();
  if (!trimmed) return;
  update((c) => ({
    ...c,
    customSkills: [
      ...(c.customSkills ?? []),
      { id: crypto.randomUUID(), name: trimmed, ability, proficiency: 'proficient' as ProficiencyLevel }
    ]
  }));
}

export function updateCustomSkill(id: string, patch: Partial<Omit<CustomSkill, 'id'>>) {
  update((c) => ({
    ...c,
    customSkills: (c.customSkills ?? []).map((s) => (s.id === id ? { ...s, ...patch } : s))
  }));
}

export function removeCustomSkill(id: string) {
  update((c) => ({ ...c, customSkills: (c.customSkills ?? []).filter((s) => s.id !== id) }));
}

/** Cycle a custom skill through the same tiers as a real one. */
export function cycleCustomSkillProficiency(id: string) {
  update((c) => ({
    ...c,
    customSkills: (c.customSkills ?? []).map((s) =>
      s.id === id ? { ...s, proficiency: nextProficiency(s.proficiency) } : s
    )
  }));
}

/** An attack that isn't a weapon in the pack. */
export function addCustomAttack(name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  update((c) => ({
    ...c,
    customAttacks: [
      ...(c.customAttacks ?? []),
      { id: crypto.randomUUID(), name: trimmed, ability: 'str' as Ability, proficient: true }
    ]
  }));
}

export function updateCustomAttack(id: string, patch: Partial<Omit<CustomAttack, 'id'>>) {
  update((c) => ({
    ...c,
    customAttacks: (c.customAttacks ?? []).map((a) => (a.id === id ? { ...a, ...patch } : a))
  }));
}

export function removeCustomAttack(id: string) {
  update((c) => ({ ...c, customAttacks: (c.customAttacks ?? []).filter((a) => a.id !== id) }));
}

/** Remove a custom feature, and the overrides that were keyed to its name. */
export function removeCustomFeature(id: string) {
  update((c) => {
    const gone = (c.customFeatures ?? []).find((f) => f.id === id);
    const customFeatures = (c.customFeatures ?? []).filter((f) => f.id !== id);
    const featureMeta = { ...c.featureMeta };
    if (gone) delete featureMeta[featureMetaKey({ name: gone.name, source: CUSTOM_SOURCE })];
    return { ...c, featureMeta, customFeatures: customFeatures.length ? customFeatures : undefined };
  });
}

/** Enable/disable an optional class-feature variant (e.g. Blessed Strikes). */
export function setFeatureVariant(key: string, enabled: boolean) {
  update((c) => {
    const variantChoices = { ...c.variantChoices };
    if (enabled) variantChoices[key] = true;
    else delete variantChoices[key];
    return { ...c, variantChoices };
  });
}
export function addFeatureTag(key: string, tag: string) {
  update((c) => {
    const tags = c.featureMeta[key]?.tags ?? [];
    if (tags.includes(tag)) return c;
    return mergeMeta(c, key, { tags: [...tags, tag] });
  });
}
export function removeFeatureTag(key: string, tag: string) {
  update((c) => mergeMeta(c, key, { tags: (c.featureMeta[key]?.tags ?? []).filter((t) => t !== tag) }));
}

export function setAcBase(acBase: number) {
  update((c) => ({ ...c, acBase }));
}

export function toggleSaveProficiency(ability: Ability) {
  update((c) => {
    const has = c.saveProficiencies.includes(ability);
    const saveProficiencies = has
      ? c.saveProficiencies.filter((a) => a !== ability)
      : [...c.saveProficiencies, ability];
    return { ...c, saveProficiencies };
  });
}

/** The tiers a proficiency dot cycles through, in order. */
const PROF_CYCLE: ProficiencyLevel[] = ['none', 'proficient', 'expertise'];
const nextProficiency = (current: ProficiencyLevel): ProficiencyLevel =>
  PROF_CYCLE[(PROF_CYCLE.indexOf(current) + 1) % PROF_CYCLE.length];

/** Cycle a skill through none → proficient → expertise → none. */
export function cycleSkillProficiency(skill: Skill) {
  update((c) => {
    const current = c.skillProficiencies[skill] ?? 'none';
    const next = nextProficiency(current);
    const skillProficiencies = { ...c.skillProficiencies };
    if (next === 'none') delete skillProficiencies[skill];
    else skillProficiencies[skill] = next;
    return { ...c, skillProficiencies };
  });
}

// --- Inventory & spells (fed by quick import) ---

/** Add a catalog item to the inventory, or bump quantity if already held. */
export function addInventoryItem(ref: CatalogRef) {
  update((c) => {
    const idx = c.inventory.findIndex(
      (i) => i.name === ref.name && i.source === ref.source
    );
    if (idx >= 0) {
      const inventory = c.inventory.map((i, n) =>
        n === idx ? { ...i, quantity: i.quantity + 1 } : i
      );
      return { ...c, inventory };
    }
    return {
      ...c,
      inventory: [...c.inventory, { ...ref, quantity: 1, equipped: false }]
    };
  });
}

export function toggleEquipped(index: number) {
  update((c) => ({
    ...c,
    inventory: c.inventory.map((i, n) =>
      n === index ? { ...i, equipped: !i.equipped } : i
    )
  }));
}

export function setItemQuantity(index: number, quantity: number) {
  update((c) => ({
    ...c,
    inventory: c.inventory
      .map((i, n) => (n === index ? { ...i, quantity: Math.max(0, quantity) } : i))
      .filter((i) => i.quantity > 0)
  }));
}

export function removeInventoryItem(index: number) {
  update((c) => {
    const gone = c.inventory[index];
    const inventory = c.inventory.filter((_, n) => n !== index);
    // Deleting a container must not leave its contents pointing at nothing:
    // the tree would surface them anyway, but the document would carry a
    // dangling pointer for good.
    const freed = gone?.id
      ? inventory.map((i) => (i.container === gone.id ? { ...i, container: undefined } : i))
      : inventory;
    // Removing the last thing in a bag leaves a bag that is no longer one.
    const parent = gone?.container;
    const pruned =
      parent && !freed.some((i) => i.container === parent)
        ? freed.map((i) => (i.id === parent && i.isContainer ? { ...i, isContainer: false } : i))
        : freed;
    return { ...c, inventory: pruned };
  });
}

/** Set (or clear, when blank) a custom display name for an inventory item. */
export function renameInventoryItem(index: number, label: string) {
  const trimmed = label.trim();
  update((c) => ({
    ...c,
    inventory: c.inventory.map((i, n) =>
      n === index ? { ...i, label: trimmed || undefined } : i
    )
  }));
}

/**
 * Set (or clear, when blank) the player's own description of an inventory item.
 * Custom entries have no catalog text, so this is where their rules live.
 */
export function setItemDescription(index: number, description: string) {
  update((c) => ({
    ...c,
    inventory: c.inventory.map((i, n) => (n === index ? withDescription(i, description) : i))
  }));
}

/** Set (or clear, when blank) the player's own description of a spell. */
export function setSpellDescription(index: number, description: string) {
  update((c) => ({
    ...c,
    spells: c.spells.map((s, n) => (n === index ? withDescription(s, description) : s))
  }));
}

/** Attach a description, dropping the field entirely when it is blank. */
function withDescription<T extends { description?: string }>(entry: T, description: string): T {
  const trimmed = description.trim();
  if (trimmed) return { ...entry, description: trimmed };
  const { description: _drop, ...rest } = entry;
  return rest as T;
}

/** Toggle attunement, refusing to exceed the attunement limit. */
export function toggleAttuned(index: number) {
  update((c) => {
    const item = c.inventory[index];
    if (!item) return c;
    const attuning = !item.attuned;
    const count = c.inventory.filter((i) => i.attuned).length;
    if (attuning && count >= ATTUNEMENT_LIMIT) return c; // at the limit
    return {
      ...c,
      inventory: c.inventory.map((i, n) => (n === index ? { ...i, attuned: attuning } : i))
    };
  });
}

export function setItemProficient(index: number, proficient: boolean) {
  update((c) => ({
    ...c,
    inventory: c.inventory.map((i, n) => (n === index ? { ...i, proficient } : i))
  }));
}

/** Add a spell to the known/prepared list, ignoring duplicates. */
export function addSpell(ref: CatalogRef) {
  update((c) => {
    if (c.spells.some((s) => s.name === ref.name && s.source === ref.source)) return c;
    return { ...c, spells: [...c.spells, { ...ref, status: 'known' as const }] };
  });
}

/**
 * Set whether a spell is prepared. Leaves its favorite mark alone; a spell
 * still carrying the legacy `'favorite'` status keeps being a favorite.
 */
export function setSpellStatus(index: number, status: SpellStatus) {
  update((c) => ({
    ...c,
    spells: c.spells.map((s, n) =>
      n === index ? { ...s, status, favorite: isFavoriteSpell(s) || undefined, prepared: undefined } : s
    )
  }));
}

/** Mark or unmark a spell as a favorite. Leaves whether it is prepared alone. */
export function setSpellFavorite(index: number, favorite: boolean) {
  update((c) => ({
    ...c,
    spells: c.spells.map((s, n) =>
      n === index ? { ...s, status: spellStatus(s), favorite: favorite || undefined, prepared: undefined } : s
    )
  }));
}

/** Mark/unmark a spell as granted by a feature/item (sets the source label). */
export function setSpellGranted(index: number, grantedBy: string | undefined) {
  update((c) => ({
    ...c,
    spells: c.spells.map((s, n) => (n === index ? { ...s, grantedBy: grantedBy || undefined } : s))
  }));
}

export function removeSpell(index: number) {
  update((c) => ({ ...c, spells: c.spells.filter((_, n) => n !== index) }));
}

// --- Hit points ---

export function setHp(field: 'current' | 'max' | 'temp', value: number) {
  update((c) => ({ ...c, hp: { ...c.hp, [field]: Math.max(0, value) } }));
}

// --- Resources (limited-use features) ---

export function addResource(resource: Omit<Resource, 'id'>) {
  update((c) => ({
    ...c,
    resources: [...c.resources, { ...resource, id: crypto.randomUUID() }]
  }));
}

export function removeResource(id: string) {
  update((c) => ({ ...c, resources: c.resources.filter((r) => r.id !== id) }));
}

/** Spend (+1) or restore (-1) a use, clamped to [0, max]. */
export function adjustResource(id: string, delta: number) {
  update((c) => ({
    ...c,
    resources: c.resources.map((r) =>
      r.id === id ? { ...r, used: Math.min(r.max, Math.max(0, r.used + delta)) } : r
    )
  }));
}

export function setResourceMax(id: string, max: number) {
  update((c) => ({
    ...c,
    resources: c.resources.map((r) =>
      r.id === id ? { ...r, max: Math.max(0, max), used: Math.min(r.used, Math.max(0, max)) } : r
    )
  }));
}

// --- Spell slots ---

export function setSlotMax(level: number, max: number) {
  update((c) => ({
    ...c,
    spellSlots: c.spellSlots.map((s, i) =>
      i === level - 1
        ? { max: Math.max(0, max), expended: Math.min(s.expended, Math.max(0, max)) }
        : s
    )
  }));
}

/** Set expended slots at a level directly (clamped ≥ 0; component caps to max). */
export function setSlotExpended(level: number, used: number) {
  update((c) => ({
    ...c,
    spellSlots: c.spellSlots.map((s, i) => (i === level - 1 ? { ...s, expended: Math.max(0, used) } : s))
  }));
}

/** Set expended Warlock Pact Magic slots. */
export function setPactExpended(used: number) {
  update((c) => ({ ...c, pactSlotsExpended: Math.max(0, used) }));
}

/** Toggle auto-computed slot maxes vs manual entry. */
export function setSpellSlotsAuto(auto: boolean) {
  update((c) => ({ ...c, spellSlotsAuto: auto }));
}

/** Expend (+1) or recover (-1) a slot at a level, clamped to [0, max]. */
export function adjustSlot(level: number, delta: number) {
  update((c) => ({
    ...c,
    spellSlots: c.spellSlots.map((s, i) =>
      i === level - 1
        ? { ...s, expended: Math.min(s.max, Math.max(0, s.expended + delta)) }
        : s
    )
  }));
}

// --- Buffs & effects ---

export function addBuff(buff: Omit<Buff, 'id'>) {
  update((c) => ({ ...c, buffs: [...c.buffs, { ...buff, id: crypto.randomUUID() }] }));
}

export function removeBuff(id: string) {
  update((c) => ({ ...c, buffs: c.buffs.filter((b) => b.id !== id) }));
}

/**
 * Toggle a buff. Activating a concentration buff drops any other concentration
 * buff, since you can only concentrate on one effect at a time.
 */
export function toggleBuff(id: string) {
  update((c) => {
    const target = c.buffs.find((b) => b.id === id);
    if (!target) return c;
    const activating = !target.active;
    const buffs = c.buffs.map((b) => {
      if (b.id === id) return { ...b, active: activating };
      // Turning on a concentration buff ends other concentration effects.
      if (activating && target.concentration && b.concentration && b.active) {
        return { ...b, active: false };
      }
      return b;
    });
    return { ...c, buffs };
  });
}

// --- Conditions & exhaustion ---

export function toggleCondition(name: string) {
  update((c) => {
    const has = c.conditions.includes(name);
    const conditions = has
      ? c.conditions.filter((n) => n !== name)
      : [...c.conditions, name];
    return { ...c, conditions };
  });
}

export function setExhaustion(level: number) {
  update((c) => ({ ...c, exhaustion: Math.min(6, Math.max(0, level)) }));
}

// --- Rest & level up ---

/**
 * What recharging needs from the live app: the catalog's item lookup (for item
 * charges) and a roll that goes through the dice roller, so a "regains 1d4
 * charges" recovery shows in the log like any other roll.
 */
function rechargeContext() {
  const lookup = get(catalogLookup);
  return {
    getItem: (name: string, source: string) => lookup.getItem(name, source),
    roll: (expr: string, label: string) => rollExpr(expr, label)?.parts[0]?.total ?? 0
  };
}

export function rest(type: RestType) {
  update((c) => applyRest(c, type, rechargeContext()));
}

/** A new day: daily resources and item charges ("at dawn") recover. */
export function newDay() {
  update((c) => applyNewDay(c, rechargeContext()));
}

export function levelUp(plan: LevelUpPlan) {
  update((c) => applyLevelUp(c, plan));
}

export function spendHitDie(die: number, heal: number) {
  update((c) => spendHitDiePure(c, die, heal));
}

/** Manually adjust a hit-die pool's spent count (for ad-hoc tracking). */
export function adjustHitDie(die: number, delta: number) {
  update((c) => ({
    ...c,
    hitDice: c.hitDice.map((p) =>
      p.die === die ? { ...p, used: Math.min(p.max, Math.max(0, p.used + delta)) } : p
    )
  }));
}

export function resetCharacter() {
  store.set(syncHitDice(createCharacter()));
}

// --- Manual buffs/debuffs (buff mode) ---

/** Source label marking a modifier created by buff-mode editing. */
export const MANUAL_SOURCE = 'Manual buff';

/**
 * Apply a delta to a node's manual adjustment (one merged modifier per node).
 * This is how buff mode turns an edit into a temporary buff/debuff on the calc
 * graph instead of changing a base value.
 */
export function adjustNode(nodeId: string, delta: number) {
  update((c) => ({ ...c, modifiers: applyAdjustment(c.modifiers, nodeId, MANUAL_SOURCE, delta) }));
}

/** Net manual adjustment currently on a node (0 if none). */
export function manualAdjustment(c: Character, nodeId: string): number {
  return adjustmentValue(c.modifiers, nodeId, MANUAL_SOURCE);
}

export function clearManualModifier(nodeId: string) {
  update((c) => ({
    ...c,
    modifiers: c.modifiers.filter((m) => !(m.target === nodeId && m.source === MANUAL_SOURCE))
  }));
}

export function clearAllManualModifiers() {
  update((c) => ({ ...c, modifiers: c.modifiers.filter((m) => m.source !== MANUAL_SOURCE) }));
}

/** Snapshot the current character (for export). */
export function snapshot(): Character {
  return get(store);
}

// --- Notes ---

function noteId(): string {
  return crypto.randomUUID();
}

/** Walk a tree, calling `fn` on each node. Returns true to stop. */
function walkNodes(nodes: NoteNode[], fn: (n: NoteNode, siblings: NoteNode[], idx: number) => boolean): boolean {
  for (let i = 0; i < nodes.length; i++) {
    if (fn(nodes[i], nodes, i)) return true;
    if (isNoteFolder(nodes[i]) && walkNodes((nodes[i] as NoteFolder).children, fn)) return true;
  }
  return false;
}

/** Replace the entire notes tree. */
export function setNotes(notes: NoteNode[]) {
  update((c) => ({ ...c, notes }));
}

/** Persist the open note tabs + active tab, so the view restores on reload. */
export function setNoteTabs(open: string[], active: string | null) {
  update((c) => ({ ...c, noteTabs: { open, active } }));
}

/** Create a new document (at root or inside a folder). */
export function addNoteDoc(parentId: string | null, name: string): string {
  const id = noteId();
  update((c) => {
    const tree = [...(c.notes ?? [])];
    const doc: NoteDoc = { id, name, content: '' };
    if (!parentId) {
      tree.push(doc);
    } else {
      walkNodes(tree, (n) => {
        if (isNoteFolder(n) && n.id === parentId) {
          n.children = [...n.children, doc];
          return true;
        }
        return false;
      });
    }
    return { ...c, notes: tree };
  });
  return id;
}

/** Create a new folder (at root or inside a folder). */
export function addNoteFolder(parentId: string | null, name: string): string {
  const id = noteId();
  update((c) => {
    const tree = [...(c.notes ?? [])];
    const folder: NoteFolder = { id, name, children: [] };
    if (!parentId) {
      tree.push(folder);
    } else {
      walkNodes(tree, (n) => {
        if (isNoteFolder(n) && n.id === parentId) {
          n.children = [...n.children, folder];
          return true;
        }
        return false;
      });
    }
    return { ...c, notes: tree };
  });
  return id;
}

/** Rename a note or folder by id. */
export function renameNote(id: string, name: string) {
  update((c) => {
    const tree = [...(c.notes ?? [])];
    walkNodes(tree, (n) => {
      if (n.id === id) { n.name = name; return true; }
      return false;
    });
    return { ...c, notes: tree };
  });
}

/** Save the markdown content of a doc by id. */
export function saveNoteContent(id: string, content: string) {
  update((c) => {
    const tree = [...(c.notes ?? [])];
    walkNodes(tree, (n) => {
      if (!isNoteFolder(n) && n.id === id) { (n as NoteDoc).content = content; return true; }
      return false;
    });
    return { ...c, notes: tree };
  });
}

/** Delete a note or folder by id (removes from wherever it lives in the tree). */
export function deleteNote(id: string) {
  update((c) => {
    const tree = [...(c.notes ?? [])];
    walkNodes(tree, (_, siblings, idx) => {
      if (siblings[idx].id === id) { siblings.splice(idx, 1); return true; }
      return false;
    });
    return { ...c, notes: tree };
  });
}
