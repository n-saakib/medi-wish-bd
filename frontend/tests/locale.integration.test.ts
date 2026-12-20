import { request } from 'node:http';
import { describe, expect, it } from 'vitest';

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
/** The language an absent, wildcard or unsupported `Accept-Language` gets: the backend default under test. */
const defaultLanguage: 'bn' | 'en' = process.env.MEDI_WISH_TEST_API_LOCALE === 'bn' ? 'bn' : 'en';

function expectLanguage(reply: Reply, language: 'bn' | 'en') {
  const message = reply.body.message as string;
  if (language === 'bn') expect(message, 'a Bangla message').toMatch(bengali);
  else {
    expect(message, 'an English message').not.toMatch(bengali);
    expect(message).toMatch(/^[\x20-\x7E]+$/);
  }
}

describe('N-65-01 API message language', () => {
  it('answers 401 AUTHENTICATION_REQUIRED with the same keys in every language, bounded in size', async () => {
    const replies = await Promise.all([null, '*', 'bn', 'en', 'fr'].map(get));
    for (const reply of replies) {
      expect(reply.status).toBe(401);
      expect(reply.body.code).toBe('AUTHENTICATION_REQUIRED');
      expect(Object.keys(reply.body).sort()).toEqual(Object.keys(replies[0].body).sort());
      expect(Buffer.byteLength(reply.raw)).toBeLessThan(512);
      expect((reply.body.message as string).length).toBeLessThanOrEqual(200);
      expect(typeof reply.body.requestId).toBe('string');
    }
  });

  it('answers in Bangla for bn and in English for en, whatever the default', async () => {
    const bn = await get('bn');
    const en = await get('en');
    expectLanguage(bn, 'bn');
    expectLanguage(en, 'en');
    expect(bn.body.message).not.toBe(en.body.message);
  });

  it('falls back to the backend default for an absent header, a wildcard and an unsupported language', async () => {
    for (const header of [null, '*', 'fr']) {
      expectLanguage(await get(header), defaultLanguage);
    }
  });

  it('sends the same request correlation in the header and the body whichever language answered', async () => {
    for (const header of ['bn', 'en']) {
      const reply = await get(header);
      const id = reply.headers['x-request-id'];
      expect(typeof id === 'string' ? id : '').toBe(reply.body.requestId);
    }
  });
});
