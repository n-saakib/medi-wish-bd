import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  gatewayPageTitle, gatewaySessionPath, startGatewayStub, storePasswordVariable, stubControlPaths, type GatewayStub,
  type StubCalls,
} from './browser/paymentGatewayStub';

// The Ticket 27 browser specs trust this stand-in to answer the jar exactly as scripted and to record what the jar
// sent: a stub that ignored its script, lost a held call, kept the store password or served the gateway page at another
// amount would let a real defect pass (or fail a correct build).

const storePassword = 'synthetic-store-password-0001';
let stub: GatewayStub;

function sessionForm(fields: Record<string, string> = {}): string {
  return new URLSearchParams({
    store_id: 'synthetic-store', store_passwd: storePassword, total_amount: '117.25', currency: 'BDT',
    tran_id: 'MWP0123456789ABCDEFGHJK', cus_name: 'Synthetic Name', ...fields,
  }).toString();
}

function initiate(body = sessionForm()): Promise<Response> {
  return fetch(`${stub.origin}${gatewaySessionPath}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
  });
}

const control = (name: keyof typeof stubControlPaths, body?: unknown) => fetch(`${stub.origin}${stubControlPaths[name]}`, {
  method: name === 'calls' ? 'GET' : 'POST',
  ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
});

async function calls(): Promise<StubCalls> {
  return await (await control('calls')).json() as StubCalls;
}

beforeEach(async () => { stub = await startGatewayStub(0, storePassword, { holdLimitMs: 5_000 }); });
afterEach(async () => { await stub.close(); });

describe('paymentGatewayStub', () => {
  it('answers SESSION by default with a session key and a gateway page on its own origin, and records the form', async () => {
    const response = await initiate();
    expect(response.status).toBe(200);
    const body = await response.json() as Record<string, string>;
    expect(Object.keys(body).sort()).toEqual(['GatewayPageURL', 'sessionkey', 'status']);
    expect(body.status).toBe('SUCCESS');
    expect(body.sessionkey).toMatch(/^[0-9a-f]{32}$/);
    expect(body.GatewayPageURL).toBe(`${stub.origin}/gateway/${body.sessionkey}`);

    const recorded = await calls();
    expect(recorded.held).toBe(0);
    expect(recorded.calls).toHaveLength(1);
    expect(recorded.calls[0]).toEqual({
      step: 'SESSION', credentialMatches: true, sessionKey: body.sessionkey,
      fields: { store_id: 'synthetic-store', total_amount: '117.25', currency: 'BDT', tran_id: 'MWP0123456789ABCDEFGHJK',
        cus_name: 'Synthetic Name' },
    });
    expect(JSON.stringify(recorded)).not.toContain(storePassword);
  });

  it('reports a wrong store password only as credentialMatches false', async () => {
    await initiate(sessionForm({ store_passwd: 'another-password' }));
    const [call] = (await calls()).calls;
    expect(call.credentialMatches).toBe(false);
    expect(JSON.stringify(call)).not.toContain('another-password');
  });

  it('serves the gateway page with the received amount and currency, and 404 for an unknown session', async () => {
    const { GatewayPageURL } = await (await initiate()).json() as { GatewayPageURL: string };
    const page = await fetch(GatewayPageURL);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(`<title>${gatewayPageTitle}</title>`);
    expect(html).toContain('<span id="amount">117.25</span>');
    expect(html).toContain('<span id="currency">BDT</span>');
    expect(html).not.toMatch(/<button|<form/i);
    expect((await fetch(`${stub.origin}/gateway/${'0'.repeat(32)}`)).status).toBe(404);
  });

  it('follows the script in order, then falls back to SESSION', async () => {
    expect((await control('script', { steps: ['FAILED', 'SESSION'] })).status).toBe(204);
    const failed = await (await initiate()).json() as Record<string, string>;
    expect(Object.keys(failed).sort()).toEqual(['failedreason', 'status']);
    expect(failed.status).toBe('FAILED');
    expect((await (await initiate()).json() as Record<string, string>).status).toBe('SUCCESS');
    expect((await (await initiate()).json() as Record<string, string>).status).toBe('SUCCESS');
    expect((await calls()).calls.map((call) => [call.step, call.sessionKey === null])).toEqual([
      ['FAILED', true], ['SESSION', false], ['SESSION', false],
    ]);
  });

  it('refuses an unknown step and keeps the previous script', async () => {
    expect((await control('script', { steps: ['TIMEOUT'] })).status).toBe(400);
    expect((await control('script', { steps: 'HOLD' })).status).toBe(400);
    expect((await (await initiate()).json() as Record<string, string>).status).toBe('SUCCESS');
  });

  it('records two held calls before either is released, then answers both with SESSION', async () => {
    await control('script', { steps: ['HOLD', 'HOLD'] });
    const first = initiate();
    const second = initiate(sessionForm({ tran_id: 'MWP0000000000000000000002' }));
    await expect.poll(async () => (await calls()).held).toBe(2);
    expect((await calls()).calls.map((call) => call.step)).toEqual(['HOLD', 'HOLD']);
    expect((await control('release')).status).toBe(204);
    for (const answer of await Promise.all([first, second])) {
      expect((await answer.json() as Record<string, string>).status).toBe('SUCCESS');
    }
    expect((await calls()).held).toBe(0);
  });

  it('releases a forgotten hold at its bound', async () => {
    await stub.close();
    stub = await startGatewayStub(0, storePassword, { holdLimitMs: 200 });
    await control('script', { steps: ['HOLD'] });
    const started = Date.now();
    expect((await (await initiate()).json() as Record<string, string>).status).toBe('SUCCESS');
    expect(Date.now() - started).toBeGreaterThanOrEqual(150);
  });

  it('reset clears the calls, the script and the sessions and releases a held call', async () => {
    const { GatewayPageURL } = await (await initiate()).json() as { GatewayPageURL: string };
    await control('script', { steps: ['HOLD', 'FAILED'] });
    const held = initiate();
    await expect.poll(async () => (await calls()).held).toBe(1);
    expect((await control('reset')).status).toBe(204);
    expect((await (await held).json() as Record<string, string>).status).toBe('SUCCESS');
    expect(await calls()).toEqual({ calls: [], held: 0 });
    expect((await fetch(GatewayPageURL)).status).toBe(404);
    expect((await (await initiate()).json() as Record<string, string>).status, 'the FAILED step was cleared').toBe('SUCCESS');
  });

  it('answers 404 elsewhere and 405 for a control route with the wrong method', async () => {
    expect((await fetch(`${stub.origin}/`)).status).toBe(404);
    expect((await fetch(`${stub.origin}${gatewaySessionPath}`)).status).toBe(404);
    expect((await fetch(`${stub.origin}${stubControlPaths.reset}`)).status).toBe(405);
    expect((await fetch(`${stub.origin}/__stub/other`, { method: 'POST' })).status).toBe(404);
  });

  it('runs as a child process on the given port with the store password from the environment', async () => {
    const probe = await startGatewayStub(0, '');
    const port = probe.port;
    await probe.close();
    const child = spawn(process.execPath, [path.join(import.meta.dirname, 'browser/paymentGatewayStub.ts'), String(port)], {
      env: { ...process.env, [storePasswordVariable]: storePassword }, stdio: 'ignore',
    });
    const exited = once(child, 'exit');
    try {
      const origin = `http://127.0.0.1:${port}`;
      await expect.poll(async () => (await fetch(`${origin}${stubControlPaths.calls}`).catch(() => null))?.status ?? 0,
        { timeout: 15_000 }).toBe(200);
      await fetch(`${origin}${gatewaySessionPath}`, { method: 'POST', body: sessionForm() });
      const recorded = await (await fetch(`${origin}${stubControlPaths.calls}`)).json() as StubCalls;
      expect(recorded.calls.map((call) => call.credentialMatches)).toEqual([true]);
    } finally {
      child.kill();
      await exited;
    }
  }, 30_000);
});
