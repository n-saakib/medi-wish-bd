import { test } from '@playwright/test';

/** Asia/Dhaka midnight is 18:00 UTC (UTC+6, no DST); fixtures that name today's date keep 5 minutes clear of it. */
const midnightUtcMs = 18 * 60 * 60 * 1000;
const guardMs = 5 * 60 * 1000;

/**
 * Milliseconds until the 17:55–18:05 UTC guard window around Dhaka midnight is over (a second past its end), or 0
 * when `now` is outside it. Pure apart from the clock.
 */
export function msUntilAwayFromDhakaMidnight(now = new Date()): number {
  const utcMs = ((now.getUTCHours() * 60 + now.getUTCMinutes()) * 60 + now.getUTCSeconds()) * 1000 + now.getUTCMilliseconds();
  const offset = utcMs - midnightUtcMs;
  return Math.abs(offset) <= guardMs ? guardMs + 1000 - offset : 0;
}

/**
 * Waits until the guard window is over, so a run that happens to cross Dhaka midnight pauses for at most about ten
 * minutes instead of failing every test that starts inside it. In a test or hook the wait is added to its timeout;
 * a fixture with its own timeout passes `extendTimeout: false`.
 */
export async function waitUntilAwayFromDhakaMidnight({ extendTimeout = true } = {}): Promise<void> {
  const ms = msUntilAwayFromDhakaMidnight();
  if (ms === 0) return;
  if (extendTimeout) {
    const info = test.info();
    info.setTimeout(info.timeout + ms);
  }
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}
