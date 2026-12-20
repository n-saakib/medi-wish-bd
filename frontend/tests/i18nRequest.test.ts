import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import english from '../messages/en.json';

const cookieStore = vi.hoisted(() => ({ value: undefined as string | undefined, read: vi.fn() }));
const requestHeaders = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      cookieStore.read(name);
      return name === 'NEXT_LOCALE' && cookieStore.value !== undefined ? { name, value: cookieStore.value } : undefined;
    },
  }),
  headers: requestHeaders,
}));
// `getRequestConfig` hands its callback back, so the test can call the request configuration directly.
vi.mock('next-intl/server', () => ({ getRequestConfig: (callback: unknown) => callback }));

type RequestConfig = (parameters: { requestLocale: Promise<string | undefined> }) => Promise<{ locale: string; messages: unknown }>;

async function requestConfig(): Promise<RequestConfig> {
  vi.resetModules();
  return (await import('../src/i18n/request')).default as unknown as RequestConfig;
}

async function resolved(cookie: string | undefined, fallback: string | undefined) {
  cookieStore.value = cookie;
  if (fallback === undefined) vi.stubEnv('MEDI_WISH_DEFAULT_LOCALE', undefined as unknown as string);
  else vi.stubEnv('MEDI_WISH_DEFAULT_LOCALE', fallback);
  return (await requestConfig())({ requestLocale: Promise.resolve('en') });
}

beforeEach(() => { cookieStore.value = undefined; });
afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock('../messages/bn.json');
  vi.clearAllMocks();
});

describe('U-F2 request configuration (Ticket 65)', () => {
  it.each([
    ['no cookie and the variable unset', undefined, undefined, 'bn'],
    ['no cookie and the variable en', undefined, 'en', 'en'],
    ['cookie en', 'en', undefined, 'en'],
    ['cookie bn with the variable en', 'bn', 'en', 'bn'],
    ['cookie fr with the variable en', 'fr', 'en', 'en'],
    ['cookie fr with the variable unset', 'fr', undefined, 'bn'],
  ])('%s gives %s', async (_name, cookie, fallback, expected) => {
    const config = await resolved(cookie, fallback);
    expect(config.locale).toBe(expected);
    expect(cookieStore.read).toHaveBeenCalledWith('NEXT_LOCALE');
  });

  it('serves exactly en.json for en', async () => {
    expect((await resolved('en', undefined)).messages).toEqual(english);
  });

  it('serves exactly bn.json for bn', async () => {
    const config = await resolved('bn', 'en');
    // A variable path: the file does not exist before Ticket 65 T2, and a missing file must fail this case only.
    const banglaPath = '../messages/bn.json';
    const bangla = (await import(/* @vite-ignore */ banglaPath)).default as unknown;
    expect(config.messages).toEqual(bangla);
    // Not `not.toEqual(english)`: the T2 scaffold is a copy of en.json whose `language` namespace alone is Bangla (T3 translates
    // the rest), so the one thing every version of bn.json must show is a Bangla `language` namespace.
    const language = (config.messages as { language?: Record<string, string> }).language;
    expect(Object.keys(language ?? {}).sort(), 'the frozen language keys').toEqual(['switchToBangla', 'switchToEnglish']);
    expect(language?.switchToBangla, 'the Bangla language name is in Bengali script').toMatch(/[\u0980-\u09FF]/);
  });

  it('never merges English into Bangla: a key missing from bn.json stays absent', async () => {
    const without = { header: { trackOrder: 'ট্র্যাক' } };
    vi.doMock('../messages/bn.json', () => ({ default: without }));
    const config = await resolved('bn', undefined);
    expect(config.messages).toEqual(without);
    expect((config.messages as { header: Record<string, string> }).header.signIn).toBeUndefined();
  });

  it('ignores Accept-Language and every request header', async () => {
    requestHeaders.mockResolvedValue(new Headers({ 'accept-language': 'en-US,en' }));
    expect((await resolved(undefined, undefined)).locale).toBe('bn');
    expect(requestHeaders).not.toHaveBeenCalled();
  });
});
