/**
 * The retry memory of checkout (plan E9): the current `placementId` and the mode it was made in, nothing else, in
 * `sessionStorage['mediwish.checkout']` as `{"v":1,"placementId":"…","mode":"guest"|"account"}`. When storage is
 * blocked or full, the record lives in memory for this page view.
 */
export type CheckoutMode = 'guest' | 'account';
type PlacementRecord = { v: 1; placementId: string; mode: CheckoutMode };

export const placementStorageKey = 'mediwish.checkout';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The record kept in memory because storage refused it; it wins over storage until cleared. */
let fallback: PlacementRecord | null = null;

function parse(raw: string | null): PlacementRecord | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (Object.keys(record).length !== 3 || record.v !== 1 || typeof record.placementId !== 'string'
      || !uuidPattern.test(record.placementId) || (record.mode !== 'guest' && record.mode !== 'account')) {
      return null;
    }
    return { v: 1, placementId: record.placementId, mode: record.mode };
  } catch {
    return null;
  }
}

function readRecord(): PlacementRecord | null {
  if (fallback) return fallback;
  try {
    return parse(window.sessionStorage.getItem(placementStorageKey));
  } catch {
    return null;
  }
}

/** The stored id when the record was made in `mode`; a record of the other mode is left as it is. */
export function readPlacementId(mode: CheckoutMode): string | null {
  const record = readRecord();
  return record?.mode === mode ? record.placementId : null;
}

/** Stores `placementId` for `mode`, replacing any record (of either mode). */
export function storePlacementId(mode: CheckoutMode, placementId: string): void {
  const record: PlacementRecord = { v: 1, placementId, mode };
  try {
    window.sessionStorage.setItem(placementStorageKey, JSON.stringify(record));
    fallback = null;
  } catch {
    fallback = record;
  }
}

/**
 * Forgets the record when it holds `placementId`: an Order for that id is known (or, for a guest, nothing was placed
 * with it). A record replaced since then (another checkout of this tab) is left as it is.
 */
export function clearPlacementId(placementId: string): void {
  if (readRecord()?.placementId !== placementId) return;
  fallback = null;
  try {
    window.sessionStorage.removeItem(placementStorageKey);
  } catch {
    // Storage blocked: only the in-memory record existed.
  }
}

export function resetPlacementAttemptForTests(): void {
  fallback = null;
}
