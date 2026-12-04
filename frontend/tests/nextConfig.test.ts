import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

describe('next.config', () => {
  it('keeps cached catalog reads in memory only, never flushed to disk (Ticket 20 U5)', () => {
    expect(nextConfig.experimental?.isrFlushToDisk).toBe(false);
  });
});
