import { request } from 'node:http';
import { expect, it } from 'vitest';

/*
 * Ticket 65 N-65-01: the real backend answers in the language of `Accept-Language` and falls back to the backend default
 * (Bangla in production; English in the test cluster once the T2 pin `MEDI_WISH_TEST_API_LOCALE=en` is set). Node's
 * `fetch` always adds `accept-language: *`, so every request here uses `node:http`, which sends exactly the headers given
 * and so can leave the header out.
 */

type Reply = { status: number; headers: Record<string, string | string[] | undefined>; raw: string; body: Record<string, unknown> };

function apiUrl(): URL {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return new URL('/api/staff/products', baseUrl);
}

function get(acceptLanguage: string | null): Promise<Reply> {
  const url = apiUrl();
  const headers: Record<string, string> = acceptLanguage === null ? {} : { 'Accept-Language': acceptLanguage };
  return new Promise((resolve, reject) => {
    const call = request(url, { method: 'GET', headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve({ status: response.statusCode ?? 0, headers: response.headers, raw, body: JSON.parse(raw) as Record<string, unknown> });
      });
    });
    call.on('error', reject);
    call.end();
  });
}

const bengali = /[\u0980-\u09FF]/;
/** The language an absent `Accept-Language` gets: the backend default under test. */
const defaultLanguage: 'bn' | 'en' = process.env.MEDI_WISH_TEST_API_LOCALE === 'bn' ? 'bn' : 'en';

function expectLanguage(reply: Reply, language: 'bn' | 'en') {
  const message = reply.body.message as string;
  if (language === 'bn') expect(message, 'a Bangla message').toMatch(bengali);
  else {
    expect(message, 'an English message').not.toMatch(bengali);
    expect(message).toMatch(/^[\x20-\x7E]+$/);
  }
}

it.each([
  { language: 'none', header: null, expected: defaultLanguage },
  { language: 'bn', header: 'bn', expected: 'bn' },
  { language: 'en', header: 'en', expected: 'en' },
] as const)('N-65-01 Accept-Language $language answers in $expected with the same keys and one request id',
  async ({ header, expected }) => {
    const reply = await get(header);

    expect(reply.status).toBe(401);
    expect(reply.body.code).toBe('AUTHENTICATION_REQUIRED');
    expect(Object.keys(reply.body).sort()).toEqual(['code', 'message', 'requestId']);
    expect(Buffer.byteLength(reply.raw)).toBeLessThan(512);
    expect((reply.body.message as string).length).toBeLessThanOrEqual(200);
    expectLanguage(reply, expected);
    expect(typeof reply.body.requestId).toBe('string');
    const id = reply.headers['x-request-id'];
    expect(typeof id === 'string' ? id : '').toBe(reply.body.requestId);
  });
