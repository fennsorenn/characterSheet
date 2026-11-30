import { describe, it, expect } from 'vitest';
import { needsPlan, isLoadable, type SourcePlan } from './sourceLoader.js';

const link = (url: string): SourcePlan => ({ state: 'ready', via: 'link', url });
const unavailable: SourcePlan = { state: 'unavailable', reason: 'nope' };

describe('needsPlan', () => {
  it('plans a source the first time it is seen', () => {
    expect(needsPlan(undefined, undefined)).toBe(true);
  });

  it('leaves in-flight work alone', () => {
    expect(needsPlan({ state: 'checking' }, 'https://x')).toBe(false);
    expect(needsPlan({ state: 'loading' }, 'https://x')).toBe(false);
  });

  it('does not re-plan a settled source without a new link', () => {
    expect(needsPlan(unavailable, undefined)).toBe(false);
    expect(needsPlan(link('https://a'), 'https://a')).toBe(false);
  });

  it('re-plans when a saved link appears or changes', () => {
    expect(needsPlan(unavailable, 'https://a')).toBe(true);
    expect(needsPlan(link('https://a'), 'https://b')).toBe(true);
    expect(needsPlan({ state: 'failed', error: 'x', retry: link('https://a') }, 'https://a')).toBe(false);
  });
});

describe('isLoadable', () => {
  it('offers a load for ready and failed (retry) plans only', () => {
    expect(isLoadable(link('https://a'))).toBe(true);
    expect(isLoadable({ state: 'failed', error: 'x', retry: link('https://a') })).toBe(true);
    expect(isLoadable(unavailable)).toBe(false);
    expect(isLoadable({ state: 'checking' })).toBe(false);
    expect(isLoadable(undefined)).toBe(false);
  });
});
