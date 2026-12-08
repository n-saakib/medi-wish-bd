import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

describe('next.config', () => {
  it('keeps cached catalog reads in memory only, never flushed to disk (Ticket 20 U5)', () => {
    expect(nextConfig.experimental?.isrFlushToDisk).toBe(false);
  });

  it('sends no-store for /track and /track/* so no tracked Order is kept (Ticket 30 D17)', async () => {
    const rules = await nextConfig.headers!();
    for (const source of ['/track', '/track/:path*']) {
      expect(rules.find((rule) => rule.source === source)?.headers).toEqual([{ key: 'Cache-Control', value: 'no-store' }]);
    }
  });
});
