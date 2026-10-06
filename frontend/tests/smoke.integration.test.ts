import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';

function apiUrl(path: string): URL {
  const baseUrl = process.env.MEDI_WISH_API_URL;
  if (!baseUrl) throw new Error('Set MEDI_WISH_API_URL to the running test backend.');
  return new URL(path, baseUrl);
}

it('smoke: anonymous profile access returns the bounded authentication error', async () => {
  const response = await fetch(apiUrl('/api/user/me'), { redirect: 'error', signal: AbortSignal.timeout(5000) });
  expect(response.status).toBe(401);
  const error = await response.json();
  expect(error.code).toBe('AUTHENTICATION_REQUIRED');
  expect(error.requestId).toEqual(expect.any(String));
  expect(error.requestId.length).toBeGreaterThan(0);
  expect(Object.keys(error).sort()).toEqual(['code', 'message', 'requestId']);
  expect(error.message).toEqual(expect.any(String));
});

it('smoke: an invalid registration returns no submitted credentials', async () => {
  const password = 'short';
  const username = `smoke.${randomBytes(4).toString('hex')}`;
  const response = await fetch(apiUrl('/api/auth/register'), {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, mobile: '01812345678', password }),
  });
  expect(response.status).toBe(400);
  const error = await response.json();
  expect(error.code).toBe('INVALID_REQUEST');
  expect(error.requestId).toEqual(expect.any(String));
  expect(Object.keys(error).sort()).toEqual(['code', 'message', 'requestId']);
  expect(error.requestId.length).toBeGreaterThan(0);
  expect(error.message).toEqual(expect.any(String));
  expect(JSON.stringify(error)).not.toContain(username);
  expect(JSON.stringify(error)).not.toContain(password);
  expect(JSON.stringify(error)).not.toContain('01812345678');
});
