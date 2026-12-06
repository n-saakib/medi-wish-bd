'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ApiClientOptions } from '../lib/api';
import { loadDeliveryFee } from '../lib/checkout';

export type DeliveryFee = {
  /** The last fee read, kept while a reload is on its way; `null` until one was read. */
  fee: string | null;
  /** The latest read failed and no other is on its way. */
  failed: boolean;
  /** A read is on its way (the first one, or a reload); `fee` is then the last fee read. */
  loading: boolean;
  /** Reads the fee again (**Try again**, or a refused placement). */
  reload(): void;
};

/**
 * The Delivery Fee from `GET /api/checkout/delivery-fee`, read by the browser once `enabled` (never on the server).
 * `api` is the test seam of the API clients.
 */
export function useDeliveryFee(api: ApiClientOptions | undefined, enabled = true): DeliveryFee {
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<{ attempt: number; fee: string | null; failed: boolean }>(
    { attempt: -1, fee: null, failed: false });
  const baseUrl = api?.baseUrl;
  const fetcher = api?.fetch;

  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    const controller = new AbortController();
    loadDeliveryFee(controller.signal, { baseUrl, fetch: fetcher }).then((fee) => {
      if (current) setOutcome({ attempt, fee, failed: false });
    }, () => {
      if (current) setOutcome((previous) => ({ attempt, fee: previous.fee, failed: true }));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [enabled, attempt, baseUrl, fetcher]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return {
    fee: outcome.fee, failed: outcome.failed && outcome.attempt === attempt, loading: enabled && outcome.attempt !== attempt, reload,
  };
}
