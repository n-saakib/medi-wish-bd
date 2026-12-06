// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearPlacementId, placementStorageKey, readPlacementId, resetPlacementAttemptForTests, storePlacementId,
} from '../src/checkout/placementAttempt';

const idA = '5f0c3b7a-8d21-4e6f-9a10-2b3c4d5e6f70';
const idB = '5f0c3b7a-8d21-4e6f-9a10-2b3c4d5e6f71';

afterEach(() => {
  vi.restoreAllMocks();
  resetPlacementAttemptForTests();
  window.sessionStorage.clear();
});

describe('placementAttempt (U-F4)', () => {
  it('stores only {v, placementId, mode} under mediwish.checkout', () => {
    storePlacementId('guest', idA);
    expect(JSON.parse(window.sessionStorage.getItem(placementStorageKey) ?? '')).toEqual({ v: 1, placementId: idA, mode: 'guest' });
    expect(readPlacementId('guest')).toBe(idA);
    expect(window.localStorage.length).toBe(0);
  });

  it('treats a malformed record as absent', () => {
    for (const raw of [
      'not json', '[]', 'null',
      JSON.stringify({ v: 2, placementId: idA, mode: 'guest' }),
      JSON.stringify({ v: 1, placementId: idA.toUpperCase(), mode: 'guest' }),
      JSON.stringify({ v: 1, placementId: idA, mode: 'staff' }),
      JSON.stringify({ v: 1, placementId: idA, mode: 'guest', extra: true }),
    ]) {
      window.sessionStorage.setItem(placementStorageKey, raw);
      expect(readPlacementId('guest')).toBeNull();
    }
  });

  it('ignores a record of the other mode and leaves it stored', () => {
    storePlacementId('account', idA);
    expect(readPlacementId('guest')).toBeNull();
    expect(readPlacementId('account')).toBe(idA);
  });

  it('replaces the record on store and forgets it on clear', () => {
    storePlacementId('account', idA);
    storePlacementId('guest', idB);
    expect(readPlacementId('account')).toBeNull();
    expect(readPlacementId('guest')).toBe(idB);
    clearPlacementId(idB);
    expect(readPlacementId('guest')).toBeNull();
    expect(window.sessionStorage.getItem(placementStorageKey)).toBeNull();
  });

  it('keeps a record that holds another id than the answered one', () => {
    storePlacementId('account', idA);
    storePlacementId('guest', idB);
    clearPlacementId(idA);
    expect(readPlacementId('guest')).toBe(idB);
  });

  it('keeps a stable in-memory id when storage refuses the write', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Quota', 'QuotaExceededError'); });
    storePlacementId('guest', idA);
    expect(readPlacementId('guest')).toBe(idA);
    expect(readPlacementId('guest')).toBe(idA);
    clearPlacementId(idB);
    expect(readPlacementId('guest')).toBe(idA);
    clearPlacementId(idA);
    expect(readPlacementId('guest')).toBeNull();
  });
});
