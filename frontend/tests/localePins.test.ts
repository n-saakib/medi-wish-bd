import { afterEach, describe, expect, it, vi } from 'vitest';
import { storefrontEnvironment } from './browser/storefrontServer';
import { apiUrl } from './browser/testApi';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

async function webServerEnvironment(): Promise<Record<string, string>> {
  vi.resetModules();
  const { default: config } = await import('../playwright.config');
  const webServer = Array.isArray(config.webServer) ? config.webServer[0] : config.webServer;
  return (webServer?.env ?? {}) as Record<string, string>;
}

describe('U-F14 English pins for the Next servers (Ticket 65, plan 4.2)', () => {
  it('pins the main Playwright server to English by default', async () => {
    vi.stubEnv('MEDI_WISH_DEFAULT_LOCALE', undefined as unknown as string);
    expect((await webServerEnvironment()).MEDI_WISH_DEFAULT_LOCALE).toBe('en');
  });

  it('lets the run environment choose another default', async () => {
    vi.stubEnv('MEDI_WISH_DEFAULT_LOCALE', 'bn');
    expect((await webServerEnvironment()).MEDI_WISH_DEFAULT_LOCALE).toBe('bn');
  });

  it('keeps the other server settings', async () => {
    const env = await webServerEnvironment();
    expect(env.MEDI_WISH_SERVER_API_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(env.MEDI_WISH_SITE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });
});

describe('U-F14 the extra storefront servers (Ticket 65, plan 4.2)', () => {
  const api = 'http://127.0.0.1:18115';
  const site = 'http://127.0.0.1:3118';

  it('pins English by default, over an inherited value, and sets the two origins', () => {
    vi.stubEnv('MEDI_WISH_DEFAULT_LOCALE', 'bn');
    const env = storefrontEnvironment(api, site);
    expect(env.MEDI_WISH_DEFAULT_LOCALE).toBe('en');
    expect(env.MEDI_WISH_SERVER_API_URL).toBe(api);
    expect(env.MEDI_WISH_SITE_URL).toBe(site);
  });

  it('gives the image rule the public API URL of the build, whatever API the server reads', () => {
    vi.stubEnv('NEXT_PUBLIC_MEDI_WISH_API_URL', undefined as unknown as string);
    expect(storefrontEnvironment('http://127.0.0.1:9', site).NEXT_PUBLIC_MEDI_WISH_API_URL).toBe(apiUrl);
  });

  it('deletes the variable for an undefined extra value: the production default', () => {
    vi.stubEnv('MEDI_WISH_DEFAULT_LOCALE', 'bn');
    const env = storefrontEnvironment(api, site, { MEDI_WISH_DEFAULT_LOCALE: undefined });
    expect('MEDI_WISH_DEFAULT_LOCALE' in env).toBe(false);
    expect(env.MEDI_WISH_SERVER_API_URL).toBe(api);
  });

  it('sets bn when asked', () => {
    expect(storefrontEnvironment(api, site, { MEDI_WISH_DEFAULT_LOCALE: 'bn' }).MEDI_WISH_DEFAULT_LOCALE).toBe('bn');
  });
});
