import { execFileSync } from 'node:child_process';
import type { APIResponse, Page, Response } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import type { Product } from './browser/catalogSupport';
import type { StoredOrder } from './browser/checkoutSupport';
import {
  approveResponseWhere, contentsRevision, expectNoReviewLeak, expectRejectedOrder, expectReviewBlock,
  forbiddenReviewKeys, forbiddenReviewText, historyLine, isApproveRequest, isRejectRequest, isReviewQueueRequest,
  javaStrip, manualReviewCopy, moneyFingerprint, reasonUnits, rejectResponseWhere, reviewApi, reviewLines, reviewRoutes,
  reviewRows, setContentsRevision, syntheticReason,
} from './browser/manualReviewSupport';
import { forbiddenOrderKeys, historyItemKeys, orderDetailKeys } from './browser/orderHistorySupport';
import { isConfirmRequest, isQueueRequest, isStaffDetailRequest, type StaffOrderDetail } from './browser/staffOrdersSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 37 browser specs trust these helpers to tell an approval from a rejection, a whole-Order decision from a
// leak into a Customer view, and one review command from another: a strip that removed U+00A0, a leak check that missed
// a nested `reason`, or a matcher that also took the confirm route would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

const approval = { decision: 'APPROVED', contentsRevision: 1, at: '2026-12-08T05:00:00Z', actor: 'moderator.m', reason: null };
const rejection = {
  decision: 'REJECTED', contentsRevision: 1, at: '2026-12-08T05:20:00Z', actor: 'admin.a', reason: 'Out of stock locally.',
};
const base = {
  id: idA, trackingNumber: tracking, version: 1, orderType: 'GUEST', status: 'PLACED', review: 'APPROVED',
  payment: { method: 'COD', state: 'NOT_COLLECTED' }, placedAt: '2026-12-08T04:42:10Z',
  lines: [{ name: 'Napa', genericName: 'Paracetamol', saleUnit: 'Strip', quantity: 1, unitPrice: '25.00',
    lineTotal: '25.00', requiresReview: true }],
  summary: { items: '25.00', saving: '0.00', deliveryFee: '17.25', total: '42.25' },
  delivery: { recipientName: 'Rahim Uddin', mobile: '01711111111', addressLine: 'House 4', city: 'Dhaka' },
  guestAccess: { credentialVersion: 1 },
  history: [{ status: 'PLACED', at: '2026-12-08T04:42:10Z', actor: null }],
  reviews: [approval],
};
const detail = (overrides: Record<string, unknown> = {}) =>
  ({ ...structuredClone(base), ...overrides }) as unknown as StaffOrderDetail;
const rejected = () => detail({ status: 'CANCELLED', review: 'REJECTED', reviews: [rejection],
  history: [base.history[0], { status: 'CANCELLED', at: rejection.at, actor: rejection.actor }] });

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('names the review routes by Order id and the Review queue by page', () => {
    expect(reviewRoutes.approve(idA)).toBe(`/api/staff/orders/${idA}/approve`);
    expect(reviewRoutes.reject(idA)).toBe(`/api/staff/orders/${idA}/reject`);
    expect(reviewRoutes.queue()).toBe('/api/staff/orders?review=PENDING&page=0');
    expect(reviewRoutes.queue(2)).toBe('/api/staff/orders?review=PENDING&page=2');
  });

  it('fills the notice texts and the counter, and keeps the staff and customer copy of the plan', () => {
    expect(manualReviewCopy.rejectionText(tracking, 'Line one\nline two'))
      .toBe('Medi Wish: your order MW-7K3Q-92XD was not approved and has been cancelled. Reason: Line one\nline two');
    expect(manualReviewCopy.rejectionSubject(tracking)).toBe('Your Medi Wish order MW-7K3Q-92XD was not approved');
    expect(manualReviewCopy.counter(501)).toBe('501/500');
    expect(manualReviewCopy.reasonLabel).toBe('Reason (sent to the customer as written)');
    expect([manualReviewCopy.approved, manualReviewCopy.rejected]).toEqual(['Order approved.', 'Order rejected and cancelled.']);
    expect(manualReviewCopy.customerStatus).toBe('Cancelled');
    expect(manualReviewCopy.wentThrough.test('Your approval went through.')).toBe(true);
    expect(historyLine('APPROVED', '8 Dec 2026, 11:00 am', 'moderator.m')).toBe('Approved · 8 Dec 2026, 11:00 am · moderator.m');
    expect(historyLine('REJECTED', 't', 'u')).toBe('Rejected · t · u');
    expect(historyLine('CANCELLED', 't', 'u')).toBe('Cancelled · t · u');
  });

  it('forbids the review keys and Ticket 33\'s internal keys, none of which a Customer projection carries', () => {
    for (const key of ['review', 'reviews', 'reason', 'actor', 'genericName', 'email', 'guestBindingHash']) {
      expect(forbiddenReviewKeys).toContain(key);
    }
    for (const key of forbiddenOrderKeys) expect(forbiddenReviewKeys).toContain(key);
    expect(new Set(forbiddenReviewKeys).size).toBe(forbiddenReviewKeys.length);
    expect([...historyItemKeys, ...orderDetailKeys].filter((key) => forbiddenReviewKeys.includes(key))).toEqual([]);
    expect(forbiddenReviewText(['r1'])).toEqual(['r1', 'not approved']);
  });

  it('makes distinct synthetic reasons within the length limit', () => {
    const [one, two] = [syntheticReason(), syntheticReason()];
    expect(one).not.toBe(two);
    expect(reasonUnits(one)).toBeLessThanOrEqual(500);
  });
});

describe('javaStrip and reasonUnits', () => {
  it('strips Java whitespace at both ends only, keeping inner line feeds', () => {
    expect(javaStrip('  \t\nreason\nsecond \r\n')).toBe('reason\nsecond');
    expect(javaStrip(' 　reason ')).toBe('reason');
    expect(javaStrip('   ')).toBe('');
  });

  it('keeps a leading or trailing no-break space, as Java strip() does', () => {
    expect(javaStrip(' reason ')).toBe(' reason ');
    expect(javaStrip('  x ')).toBe(' x');
    expect(reasonUnits(' '.repeat(500))).toBe(500);
  });

  it('counts UTF-16 code units: an emoji 2, a Bangla letter 1', () => {
    expect(reasonUnits('😀')).toBe(2);
    expect(reasonUnits('ক')).toBe(1);
    expect(reasonUnits(`  ${'x'.repeat(500)}  `)).toBe(500);
    expect(reasonUnits(`${'x'.repeat(499)}😀`)).toBe(501);
  });
});

describe('checks', () => {
  it('expectReviewBlock compares the state, the decisions in order, the actor and the reason', () => {
    expect(expectReviewBlock(detail(), { review: 'APPROVED', decisions: [
      { decision: 'APPROVED', contentsRevision: 1, actor: 'moderator.m', reason: null },
    ] })).toHaveLength(1);
    expect(() => expectReviewBlock(detail(), { review: 'PENDING', decisions: [] })).toThrow();
    expect(() => expectReviewBlock(detail(), { review: 'APPROVED', decisions: [{ decision: 'APPROVED', contentsRevision: 2 }] }))
      .toThrow();
    expect(() => expectReviewBlock(detail(), { review: 'APPROVED',
      decisions: [{ decision: 'APPROVED', contentsRevision: 1, actor: 'admin.a' }] })).toThrow();
    const two = detail({ reviews: [approval, { ...approval, contentsRevision: 2, at: '2026-12-08T06:00:00Z' }] });
    expect(() => expectReviewBlock(two, { review: 'APPROVED', decisions: [
      { decision: 'APPROVED', contentsRevision: 2 }, { decision: 'APPROVED', contentsRevision: 1 },
    ] }), 'order matters').toThrow();
    expect(() => expectReviewBlock(rejected(), { review: 'REJECTED',
      decisions: [{ decision: 'REJECTED', contentsRevision: 1, reason: 'Other.' }] })).toThrow();
  });

  it('expectRejectedOrder needs CANCELLED, REJECTED, a last rejection and the earlier lines, totals and delivery', () => {
    const before = detail({ review: 'PENDING', reviews: [] });
    expect(() => expectRejectedOrder(rejected(), before)).not.toThrow();
    expect(() => expectRejectedOrder(detail())).toThrow();
    expect(() => expectRejectedOrder(rejected(), detail({ summary: { ...base.summary, total: '1.00' } }))).toThrow();
    expect(() => expectRejectedOrder(rejected(), detail({ delivery: { ...base.delivery, city: 'Khulna' } }))).toThrow();
    expect(() => expectRejectedOrder({ ...rejected(), reviews: [rejection, approval] } as StaffOrderDetail)).toThrow();
  });

  it('expectNoReviewLeak finds a nested review key, the reason or "not approved" in any case', () => {
    const clean = JSON.stringify({ trackingNumber: tracking, status: 'CANCELLED', lines: [{ name: 'Napa' }] });
    expect(() => expectNoReviewLeak(clean, ['Out of stock'], 'clean')).not.toThrow();
    expect(() => expectNoReviewLeak(JSON.stringify({ lines: [{ reason: 'x' }] }), [], 'nested')).toThrow();
    expect(() => expectNoReviewLeak(JSON.stringify({ status: 'CANCELLED', reviews: [] }), [], 'reviews')).toThrow();
    expect(() => expectNoReviewLeak(JSON.stringify({ note: 'OUT OF STOCK' }), ['Out of stock'], 'reason')).toThrow();
    expect(() => expectNoReviewLeak(JSON.stringify({ note: 'Not Approved' }), [], 'wording')).toThrow();
  });
});

describe('API client and fixtures', () => {
  it('sends approve as exactly {version}, reject as {version, reason}, and the Review queue', async () => {
    const call = vi.fn(async () => ({}) as APIResponse);
    const api = reviewApi({ call } as unknown as ApiSession);
    await api.approve(idA, 3);
    await api.reject(idA, 4, 'Line\nnext');
    await api.queue(1);
    await api.raw('POST', reviewRoutes.approve(idA), 'version=3', { 'Content-Type': 'text/plain' }, null);
    const json = { 'Content-Type': 'application/json' };
    expect(call.mock.calls).toEqual([
      ['POST', `/api/staff/orders/${idA}/approve`, { data: '{"version":3}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/reject`, { data: '{"version":4,"reason":"Line\\nnext"}', headers: json }],
      ['GET', '/api/staff/orders?review=PENDING&page=1'],
      ['POST', `/api/staff/orders/${idA}/approve`, { data: 'version=3', headers: { 'Content-Type': 'text/plain' }, token: null }],
    ]);
  });

  it('builds flagged, mixed and plain lines', () => {
    const products = { flagged: { id: 'f' } as Product, plain: { id: 'p' } as Product };
    expect(reviewLines('flagged', products, 2)).toEqual([{ productId: 'f', quantity: 2 }]);
    expect(reviewLines('mixed', products)).toEqual([{ productId: 'f', quantity: 1 }, { productId: 'p', quantity: 1 }]);
    expect(reviewLines('plain', products)).toEqual([{ productId: 'p', quantity: 1 }]);
  });
});

describe('SQL readers', () => {
  it('reads the review rows with the reason as a length only', () => {
    const rows = [{ decision: 'REJECTED', contentsRevision: 1, orderVersion: 1, actor: 'admin.a', occurredAt: 'x',
      reasonLength: 20, hasRequestId: true }];
    vi.mocked(execFileSync).mockReturnValue(JSON.stringify(rows));
    expect(reviewRows(tracking)).toEqual(rows);
    expect(sqlOf()).toContain(`${schema}.order_reviews r LEFT JOIN ${schema}.users u ON u.id = r.actor_user_id`);
    expect(sqlOf()).toContain("'reasonLength', char_length(r.reason)");
    expect(sqlOf()).not.toMatch(/'reason', r\.reason/);
    expect(sqlOf()).toContain(`tracking_number = '${tracking}'`);
  });

  it('reads and seeds the contents revision, bumping the version', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce('4').mockReturnValueOnce('');
    expect(contentsRevision(tracking)).toBe(1);
    expect(setContentsRevision(tracking, 2)).toBe(4);
    expect(sqlOf(1)).toContain(`UPDATE ${schema}.orders SET contents_revision = 2, version = version + 1`);
    expect(sqlOf(1)).toContain('RETURNING version');
    expect(() => setContentsRevision(tracking, 3)).toThrow('setContentsRevision found no Order');
    expect(() => setContentsRevision(tracking, 0)).toThrow('needs a revision from 1');
    expect(() => setContentsRevision(tracking, 1.5)).toThrow('needs a revision from 1');
  });

  it('fingerprints the accepted snapshot and the money tables', () => {
    const stored = { trackingNumber: tracking, status: 'CANCELLED', originalTotal: '42.25', lines: [], outbox: 2 } as unknown as StoredOrder;
    vi.mocked(execFileSync).mockReturnValueOnce('payment_collections\nrefunds')
      .mockReturnValueOnce('{"payment_collections": 0, "refunds": 0}').mockReturnValueOnce(JSON.stringify([stored]));
    const print = moneyFingerprint(tracking);
    expect(print.moneyTables).toEqual({ payment_collections: 0, refunds: 0 });
    expect(print.accepted).not.toHaveProperty('status');
    expect(print.accepted).not.toHaveProperty('outbox');
    expect(sqlOf(0)).toContain("table_name ~ '(refund|collection|payment)'");
    vi.mocked(execFileSync).mockReset();
    vi.mocked(execFileSync).mockReturnValueOnce('').mockReturnValueOnce(JSON.stringify([stored]));
    expect(moneyFingerprint(tracking).moneyTables).toEqual({});
  });

  it('checks the Tracking Number and the schema before building SQL', () => {
    expect(() => reviewRows("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow('accepts only a Tracking Number');
    expect(() => setContentsRevision('mw-7k3q-92xd', 2)).toThrow('accepts only a Tracking Number');
    vi.stubEnv(testSchemaVariable, 'public');
    expect(() => contentsRevision(tracking)).toThrow('needs the schema');
    expect(() => moneyFingerprint(tracking)).toThrow('needs the schema');
    expect(execFileSync).not.toHaveBeenCalled();
  });
});

describe('request matchers and waiters', () => {
  const at = (requestPath: string, origin = apiUrl) => new URL(`${origin}${requestPath}`);

  it('tells the approve, reject, Review queue, confirm and detail routes apart on the API origin', () => {
    expect(isApproveRequest(at(`/api/staff/orders/${idA}/approve`), 'POST')).toBe(true);
    expect(isApproveRequest(at(`/api/staff/orders/${idA}/approve`), 'GET')).toBe(false);
    expect(isApproveRequest(at(`/api/staff/orders/${idA}/reject`), 'POST')).toBe(false);
    expect(isApproveRequest(at(`/api/staff/orders/${idA}/approve`, 'http://example.test'), 'POST')).toBe(false);
    expect(isRejectRequest(at(`/api/staff/orders/${idA}/reject`), 'POST')).toBe(true);
    expect(isRejectRequest(at(`/api/staff/orders/${idA}/confirm`), 'POST')).toBe(false);
    expect(isReviewQueueRequest(at('/api/staff/orders?review=PENDING&page=0'), 'GET')).toBe(true);
    expect(isReviewQueueRequest(at('/api/staff/orders?status=PLACED&page=0'), 'GET')).toBe(false);
    expect(isReviewQueueRequest(at('/api/staff/orders?page=0'), 'GET')).toBe(false);
    expect(isQueueRequest(at('/api/staff/orders?review=PENDING&page=0'), 'GET')).toBe(true);
    expect(isConfirmRequest(at(`/api/staff/orders/${idA}/approve`), 'POST')).toBe(false);
    expect(isStaffDetailRequest(at(`/api/staff/orders/${idA}/reject`), 'GET')).toBe(false);
  });

  it('waits for the next answered approve or reject response, skipping a 401', () => {
    const predicates: ((response: Response) => boolean)[] = [];
    const fakePage = {
      waitForResponse: (predicate: (response: Response) => boolean) => { predicates.push(predicate); return Promise.resolve(); },
    } as unknown as Page;
    void approveResponseWhere(fakePage);
    void rejectResponseWhere(fakePage);
    const answer = (status: number, requestPath: string) => ({
      status: () => status, url: () => `${apiUrl}${requestPath}`, request: () => ({ method: () => 'POST' }),
    }) as unknown as Response;
    const [approve, reject] = predicates;
    expect(approve(answer(409, `/api/staff/orders/${idA}/approve`))).toBe(true);
    expect(approve(answer(401, `/api/staff/orders/${idA}/approve`))).toBe(false);
    expect(approve(answer(200, `/api/staff/orders/${idA}/reject`))).toBe(false);
    expect(reject(answer(400, `/api/staff/orders/${idA}/reject`))).toBe(true);
  });
});
