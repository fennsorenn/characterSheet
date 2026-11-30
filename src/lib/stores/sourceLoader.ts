import { writable, get } from 'svelte/store';
import {
  REPO_PRESETS,
  fetchRepoIndex,
  findRepoSource,
  type RepoConfig,
  type RepoSource
} from '../data/index.js';
import { sourceKey, type SourceStatus } from '../character/sources.js';
import { addOverlayFromRepo, addOverlayFromUrl } from './catalog.js';

/**
 * How a missing content source can be brought in, worked out ahead of the
 * click so the UI only offers "Load" for the ones that will actually load.
 *
 * Resolution order: the download link the character carries (it was recorded
 * from wherever the source was loaded before), then the known 5etools repos
 * looked up by source id. A source loaded from either ends up with its link
 * recorded on the character — repo overlays carry their file URL — so the
 * repo lookup is needed at most once per source.
 */
export type SourcePlan =
  | { state: 'checking' }
  | { state: 'ready'; via: 'link'; url: string }
  | { state: 'ready'; via: 'repo'; repo: RepoConfig; source: RepoSource }
  | { state: 'unavailable'; reason: string }
  | { state: 'loading' }
  | { state: 'failed'; error: string; retry: SourcePlan };

/** Plans keyed by lowercased source id. */
export const sourcePlans = writable<Record<string, SourcePlan>>({});

const setPlan = (id: string, plan: SourcePlan) =>
  sourcePlans.update((p) => ({ ...p, [sourceKey(id)]: plan }));

export const planFor = (plans: Record<string, SourcePlan>, id: string): SourcePlan | undefined =>
  plans[sourceKey(id)];

// One index fetch per repo per session; a failed fetch is forgotten so a later
// look-up can try again (the usual cause is being offline).
const indexes = new Map<string, Promise<RepoSource[]>>();
function repoIndex(repo: RepoConfig): Promise<RepoSource[]> {
  const key = `${repo.owner}/${repo.repo}@${repo.branch}`;
  let p = indexes.get(key);
  if (!p) {
    p = fetchRepoIndex(repo);
    p.catch(() => indexes.delete(key));
    indexes.set(key, p);
  }
  return p;
}

async function resolve(status: SourceStatus): Promise<SourcePlan> {
  if (status.url) return { state: 'ready', via: 'link', url: status.url };
  let lookupFailed = false;
  for (const repo of REPO_PRESETS) {
    try {
      const hit = findRepoSource(await repoIndex(repo), status.id);
      if (hit) return { state: 'ready', via: 'repo', repo, source: hit };
    } catch {
      lookupFailed = true;
    }
  }
  return {
    state: 'unavailable',
    reason: lookupFailed
      ? 'Couldn’t reach the 5etools repos to look it up.'
      : 'Not in the 5etools prerelease or homebrew repos, and no link saved.'
  };
}

/** The saved link a plan would load from, if it is link-based. */
function planLink(plan: SourcePlan): string | undefined {
  const p = plan.state === 'failed' ? plan.retry : plan;
  return p.state === 'ready' && p.via === 'link' ? p.url : undefined;
}

/**
 * Whether a source needs (re)planning. In-flight work is left alone; otherwise
 * a source is planned once, except that a saved link the plan isn't using yet
 * (added or edited by hand) takes over.
 */
export function needsPlan(existing: SourcePlan | undefined, url: string | undefined): boolean {
  if (!existing) return true;
  if (existing.state === 'checking' || existing.state === 'loading') return false;
  return !!url && planLink(existing) !== url;
}

/**
 * Work out a plan for every missing source that doesn't have one yet. Safe to
 * call on every change of the missing list: sources already planned (or being
 * planned) are skipped. A source whose saved link changes is re-planned.
 */
export function planMissing(missing: SourceStatus[]) {
  const plans = get(sourcePlans);
  for (const status of missing) {
    if (!needsPlan(planFor(plans, status.id), status.url)) continue;
    setPlan(status.id, { state: 'checking' });
    resolve(status).then((plan) => setPlan(status.id, plan));
  }
}

/** Load one planned source. Resolves once it is active (or has failed). */
export async function loadSource(id: string): Promise<void> {
  const plan = planFor(get(sourcePlans), id);
  const ready = plan?.state === 'failed' ? plan.retry : plan;
  if (ready?.state !== 'ready') return;
  setPlan(id, { state: 'loading' });
  try {
    if (ready.via === 'link') await addOverlayFromUrl(ready.url);
    else await addOverlayFromRepo(ready.repo, ready.source);
    // Loaded: the source drops off the missing list, so the plan is moot.
    sourcePlans.update((p) => {
      const next = { ...p };
      delete next[sourceKey(id)];
      return next;
    });
  } catch (e) {
    setPlan(id, { state: 'failed', error: e instanceof Error ? e.message : String(e), retry: ready });
  }
}

/** Load every listed source that can be loaded, one after another. */
export async function loadAllSources(ids: string[]): Promise<void> {
  for (const id of ids) {
    if (isLoadable(planFor(get(sourcePlans), id))) await loadSource(id);
  }
}

/** Whether a plan offers a one-click load (a failed one can be retried). */
export const isLoadable = (plan: SourcePlan | undefined): boolean =>
  plan?.state === 'ready' || plan?.state === 'failed';
