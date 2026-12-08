import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  awaitDeliveryState, captureDirectoryFiles, capturedMessages, notificationRowCounts, notificationStatus, notificationStatusBody,
  notificationStatusRoute, parseCapturedMessage,
} from './browser/notificationStatus';
import { apiUrl, testSchemaVariable } from './browser/testApi';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

// The Ticket 26 Node and browser checks trust these helpers to tell a delivered notification from a broken contract:
// a projection that allowed an extra key, a poll that read with an expired token or a capture reader that listed a
// half-written file would let a real defect pass.

const tracking = 'MW-7K3Q-92XD';
const createdAt = '2026-12-06T09:15:30.123456Z';
const sent = { channel: 'SMS', state: 'SENT', attempts: 1, outcome: null, nextAttemptAt: null, updatedAt: '2026-12-06T09:15:35.004211Z' };
const pendingEmail = {
  channel: 'EMAIL', state: 'PENDING', attempts: 1, outcome: 'PROVIDER_UNAVAILABLE',
  nextAttemptAt: '2026-12-06T09:16:05.010Z', updatedAt: '2026-12-06T09:15:35.010Z',
};
const processed = { events: [{ type: 'ORDER_PLACED', state: 'PROCESSED', createdAt, deliveries: [sent, pendingEmail] }] };
const queued = { events: [{ type: 'ORDER_PLACED', state: 'QUEUED', createdAt, deliveries: [] }] };

function statusWith(deliveries: object[]) {
  return { events: [{ type: 'ORDER_PLACED', state: deliveries.length ? 'PROCESSED' : 'QUEUED', createdAt, deliveries }] };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('notificationStatusBody', () => {
  it('accepts the plan 3.1 examples, processed and queued', () => {
    expect(notificationStatusBody(processed)).toEqual(processed);
    expect(notificationStatusBody(queued)).toEqual(queued);
    expect(notificationStatusBody({ events: [] })).toEqual({ events: [] });
  });

  it.each([
    ['an extra top-level key', { ...processed, trackingNumber: tracking }],
    ['no events list', { events: null }],
    ['an extra event key', { events: [{ ...queued.events[0], id: 'x' }] }],
    ['a missing event key', { events: [{ type: 'ORDER_PLACED', state: 'QUEUED', deliveries: [] }] }],
    ['an unknown event state', { events: [{ ...queued.events[0], state: 'DONE' }] }],
    ['a QUEUED event with deliveries', { events: [{ ...processed.events[0], state: 'QUEUED' }] }],
    ['a recipient in a delivery', statusWith([{ ...sent, recipient: '01712345678' }])],
    ['a dedupe key in a delivery', statusWith([{ ...sent, dedupeKey: '0123456789ABCDEFGHJK' }])],
    ['a missing delivery key', statusWith([{ channel: 'SMS', state: 'SENT', attempts: 1, outcome: null, updatedAt: sent.updatedAt }])],
    ['an unknown channel', statusWith([{ ...sent, channel: 'PUSH' }])],
    ['an unknown delivery state', statusWith([{ ...sent, state: 'DELIVERED' }])],
    ['an unknown outcome', statusWith([{ ...pendingEmail, outcome: 'RETRIES_EXHAUSTED' }])],
    ['an outcome on SENT', statusWith([{ ...sent, outcome: 'PROVIDER_UNKNOWN' }])],
    ['a negative attempt count', statusWith([{ ...sent, attempts: -1 }])],
    ['a fractional attempt count', statusWith([{ ...sent, attempts: 1.5 }])],
    ['PENDING without a next attempt', statusWith([{ ...pendingEmail, nextAttemptAt: null }])],
    ['a next attempt when not PENDING', statusWith([{ ...sent, nextAttemptAt: pendingEmail.nextAttemptAt }])],
    ['a time that is not UTC ISO-8601', statusWith([{ ...sent, updatedAt: '06/12/2026' }])],
    ['EMAIL before SMS', statusWith([pendingEmail, sent])],
    ['two SMS deliveries', statusWith([sent, sent])],
  ])('refuses %s', (_, body) => {
    expect(() => notificationStatusBody(body)).toThrow();
  });

  it('never puts a value from the body into its error', () => {
    const marker = 'MW-SECR-ETXX';
    for (const body of [{ events: [{ ...queued.events[0], type: 7, state: marker }] }, statusWith([{ ...sent, state: marker }])]) {
      expect(() => notificationStatusBody(body)).toThrow(expect.objectContaining({
        message: expect.not.stringContaining(marker) as unknown as string,
      }));
    }
  });
});

describe('notificationStatus', () => {
  it('posts the Tracking Number in a JSON body with the Bearer token, never in the URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(queued), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const answer = await notificationStatus('access-token', tracking);

    expect(answer.response.status).toBe(200);
    expect(answer.body).toEqual(queued);
    expect(answer.text).toBe(JSON.stringify(queued));
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe(`${apiUrl}${notificationStatusRoute}`);
    expect(init).toEqual({
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer access-token' },
      body: JSON.stringify({ trackingNumber: tracking }),
    });
  });

  it('sends no Authorization header without a token, uses the given base URL, and keeps a non-JSON answer as text', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('not json', { status: 415 }));
    vi.stubGlobal('fetch', fetchMock);

    const answer = await notificationStatus(null, tracking, 'http://127.0.0.1:8080');

    expect(answer).toMatchObject({ text: 'not json', body: null });
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe(`http://127.0.0.1:8080${notificationStatusRoute}`);
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('passes a given abort signal to fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(queued), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const signal = new AbortController().signal;

    await notificationStatus('access-token', tracking, apiUrl, signal);

    expect((fetchMock.mock.calls[0] as [URL, RequestInit])[1].signal).toBe(signal);
  });
});

describe('awaitDeliveryState', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(0);
  });

  /**
   * The status route answers queued until `sentAt` (fake ms), then the SMS delivery as `sentState`; returns every read
   * with its fake time and Authorization header.
   */
  function statusUntil(sentAt: number, sentState: object = sent) {
    const reads: { at: number; authorization: string }[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: URL, init: RequestInit) => {
      reads.push({ at: Date.now(), authorization: (init.headers as Record<string, string>).Authorization });
      return Promise.resolve(new Response(JSON.stringify(Date.now() >= sentAt ? statusWith([sentState]) : queued),
        { status: 200 }));
    }));
    return reads;
  }

  it('returns the delivery once it reaches the state, signing in again when the token is half its 10 s lifetime old', async () => {
    const reads = statusUntil(6_000);
    let issued = 0;
    const signIn = vi.fn(() => Promise.resolve(`token-${++issued}`));

    const pending = awaitDeliveryState(signIn, tracking, 'SMS', 'SENT', 15_000);
    await vi.advanceTimersByTimeAsync(7_000);

    await expect(pending).resolves.toEqual(sent);
    expect(signIn).toHaveBeenCalledTimes(2);
    expect(reads[0]?.authorization).toBe('Bearer token-1');
    expect(reads.at(-1)?.authorization).toBe('Bearer token-2');
    expect(reads.at(-1)?.at).toBeGreaterThanOrEqual(6_000);
    // No read used the first token once it was more than half its lifetime old.
    expect(reads.filter((read) => read.authorization === 'Bearer token-1').every((read) => read.at <= 5_000)).toBe(true);
  });

  it('fails at the deadline, naming only the channel and the states', async () => {
    statusUntil(Number.MAX_SAFE_INTEGER);
    const pending = awaitDeliveryState(() => Promise.resolve('token'), tracking, 'SMS', 'SENT', 1_000);
    const failure = expect(pending).rejects.toThrow('The SMS delivery was absent, not SENT, after 1000 ms');
    await vi.advanceTimersByTimeAsync(1_500);
    await failure;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('fails at once when the delivery ends in another terminal state', async () => {
    statusUntil(0, { ...sent, state: 'FAILED', outcome: 'REJECTED' });
    await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'SMS', 'SENT', 15_000))
      .rejects.toThrow('The SMS delivery ended FAILED instead of SENT');
  });

  it('fails on any answer other than 200', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ code: 'ACCESS_DENIED', message: 'Access is denied.', requestId: 'r1' }), { status: 403 })));
    await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 15_000))
      .rejects.toThrow('The notification status answered 403');
  });

  it('gives each read a signal that aborts at the remaining deadline, so a stalled answer fails at the deadline', async () => {
    // `AbortSignal.timeout` runs on the real clock, so this case uses real timers and a short deadline.
    vi.useRealTimers();
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((_url: URL, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init.signal!;
      signals.push(signal);
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })));
    const started = Date.now();

    await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'SMS', 'SENT', 100))
      .rejects.toThrow('The notification status did not answer within 100 ms');

    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('counts only the named event deliveries when an event type is given', async () => {
    const placedSent = { type: 'ORDER_PLACED', state: 'PROCESSED', createdAt, deliveries: [{ ...sent, channel: 'EMAIL' }] };
    const confirmedPending = {
      type: 'ORDER_CONFIRMED', state: 'PROCESSED', createdAt,
      deliveries: [{ ...pendingEmail, nextAttemptAt: '2026-12-06T09:16:05.010Z' }],
    };
    const confirmedSent = { ...confirmedPending, deliveries: [{ ...sent, channel: 'EMAIL', updatedAt: '2026-12-06T09:20:00Z' }] };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      events: Date.now() >= 1_000 ? [placedSent, confirmedSent] : [placedSent, confirmedPending],
    }), { status: 200 }))));

    // Unfiltered, the placement email (the first EMAIL delivery) is SENT at once.
    await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 15_000))
      .resolves.toEqual(placedSent.deliveries[0]);
    const pending = awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 15_000, apiUrl,
      'ORDER_CONFIRMED');
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(pending).resolves.toEqual(confirmedSent.deliveries[0]);
    // An event type the Order does not have is absent until the deadline.
    const absent = awaitDeliveryState(() => Promise.resolve('token'), tracking, 'EMAIL', 'SENT', 1_000, apiUrl, 'ORDER_CANCELLED');
    const failure = expect(absent).rejects.toThrow('The EMAIL delivery was absent, not SENT, after 1000 ms');
    await vi.advanceTimersByTimeAsync(1_500);
    await failure;
  });

  it('rethrows a fetch failure that is not the deadline abort', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('controlled connection refusal')));
    await expect(awaitDeliveryState(() => Promise.resolve('token'), tracking, 'SMS', 'SENT', 15_000))
      .rejects.toThrow('controlled connection refusal');
  });
});

describe('capture files', () => {
  const smsName = 'SMS-0123456789ABCDEFGHJK-3f2a7c1e-9b4d-4e8a-a1b2-c3d4e5f60718.json';
  const emailName = 'EMAIL-ABCDEFGHJK0123456789-0f2a7c1e-9b4d-4e8a-a1b2-c3d4e5f60718.json';
  const sms = { channel: 'SMS', dedupeKey: '0123456789ABCDEFGHJK', recipient: '01712345678', text: `Order ${tracking} placed.` };
  const email = { channel: 'EMAIL', dedupeKey: 'ABCDEFGHJK0123456789', recipient: 'a@example.test', subject: 'Order placed', text: 'Body' };
  let directory = '';

  beforeEach(() => { directory = mkdtempSync(path.join(tmpdir(), 'mw-capture-')); });
  afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

  it('lists only complete *.json files, by name, with their raw text', () => {
    writeFileSync(path.join(directory, smsName), JSON.stringify(sms));
    writeFileSync(path.join(directory, emailName), JSON.stringify(email));
    writeFileSync(path.join(directory, `${smsName}.tmp`), '{"half":');
    writeFileSync(path.join(directory, 'notes.txt'), 'other');

    expect(capturedMessages(directory)).toEqual([
      { file: emailName, text: JSON.stringify(email) },
      { file: smsName, text: JSON.stringify(sms) },
    ]);
  });

  it('reads every file for the secret scan, a .json.tmp and any other file included, by name with raw text', () => {
    writeFileSync(path.join(directory, smsName), JSON.stringify(sms));
    writeFileSync(path.join(directory, `${smsName}.tmp`), '{"half":');
    writeFileSync(path.join(directory, 'notes.txt'), 'other');

    expect(captureDirectoryFiles(directory)).toEqual([
      { file: smsName, text: JSON.stringify(sms) },
      { file: `${smsName}.tmp`, text: '{"half":' },
      { file: 'notes.txt', text: 'other' },
    ]);
  });

  it('parses the frozen SMS and email formats, with a UUID in either case', () => {
    expect(parseCapturedMessage({ file: smsName, text: JSON.stringify(sms) })).toEqual(sms);
    expect(parseCapturedMessage({ file: emailName, text: JSON.stringify(email) })).toEqual(email);
    const upperUuid = smsName.replace('3f2a7c1e-9b4d-4e8a-a1b2-c3d4e5f60718', '3F2A7C1E-9B4D-4E8A-A1B2-C3D4E5F60718');
    expect(parseCapturedMessage({ file: upperUuid, text: JSON.stringify(sms) })).toEqual(sms);
  });

  it.each([
    ['a name without a UUID', 'SMS-0123456789ABCDEFGHJK.json', sms],
    ['a lower-case channel', smsName.replace('SMS', 'sms'), sms],
    ['a lower-case dedupe key', smsName.replace('ABCDEFGHJK', 'abcdefghjk'), { ...sms, dedupeKey: '0123456789abcdefghjk' }],
    ['an upper-case extension', smsName.replace('.json', '.JSON'), sms],
    ['a key outside the alphabet', smsName.replace('0123456789ABCDEFGHJK', '0123456789ABCDEFGHJU'), { ...sms, dedupeKey: '0123456789ABCDEFGHJU' }],
    ['an extra key', smsName, { ...sms, password: 'x' }],
    ['a subject on an SMS', smsName, { ...sms, subject: 'x' }],
    ['no subject on an email', emailName, { ...email, subject: undefined }],
    ['a non-string value', smsName, { ...sms, recipient: 1712345678 }],
    ['another channel than the name', smsName, { ...sms, channel: 'EMAIL' }],
    ['another dedupe key than the name', smsName, { ...sms, dedupeKey: 'ABCDEFGHJK0123456789' }],
  ])('refuses %s', (_, file, message) => {
    expect(() => parseCapturedMessage({ file, text: JSON.stringify(message) })).toThrow();
  });

  it('refuses text that is not JSON without echoing it', () => {
    expect(() => parseCapturedMessage({ file: smsName, text: `${tracking} not json` }))
      .toThrow(expect.objectContaining({ message: 'A capture file is not JSON' }));
  });
});

describe('notificationRowCounts', () => {
  const schema = 'mw_browser_0123456789ab';
  const psql = vi.mocked(execFileSync);

  beforeEach(() => {
    vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
    vi.stubEnv('TEST_DB_PORT', '55433');
    vi.stubEnv(testSchemaVariable, schema);
  });

  it("counts the outbox rows and deliveries of that one Order in the run's schema", () => {
    psql.mockReturnValue('{"outbox" : 1, "deliveries" : 2}\n');

    expect(notificationRowCounts(tracking)).toEqual({ outbox: 1, deliveries: 2 });
    const events = `${schema}.outbox_events e WHERE e.order_id = (SELECT id FROM ${schema}.orders`
      + ` WHERE tracking_number = '${tracking}')`;
    expect(psql.mock.calls.map(([, , options]) => (options as { input: string }).input)).toEqual([
      `SELECT json_build_object('outbox', (SELECT count(*) FROM ${events}), 'deliveries', (SELECT count(*) FROM`
      + ` ${schema}.notification_deliveries d WHERE d.outbox_event_id IN (SELECT e.id FROM ${events})));`,
    ]);
  });

  it.each([
    ['a lower-case Tracking Number', schema, 'mw-7k3q-92xd', 'accepts only a Tracking Number'],
    ['SQL in the Tracking Number', schema, "MW-7K3Q-92XD' OR '1'='1", 'accepts only a Tracking Number'],
    ['no run schema', undefined, tracking, 'notificationRowCounts needs the schema'],
    ['a schema that is not a run schema', 'public', tracking, 'notificationRowCounts needs the schema'],
  ])('refuses %s without calling psql', (_, value, trackingNumber, message) => {
    vi.stubEnv(testSchemaVariable, value);

    expect(() => notificationRowCounts(trackingNumber)).toThrow(message);
    expect(psql).not.toHaveBeenCalled();
  });
});
