import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import { expectPayment } from './browser/codCollectionSupport';
import {
  afterRecord, collectedPaymentExpectation, customerPaymentKeyOrder, customerRefundKeyOrder, expectCustomerPayment,
  expectStaffRefunds, findRefund, guestRefundApi, isRefundReviewRequest, isRefundSubmitRequest, logSecretAmount,
  outboxRefundEvents, refundApi, refundCheck, refundCopy, refundEventCounts, refundRoutes, refundRows, refundRowTotal,
  reviewBody, staffRefundEntryKeyOrder, submitBody, syntheticDecisionReason, syntheticRefundReason,
} from './browser/refundSupport';
import { staffOrdersCopy } from './browser/staffOrdersSupport';
import { apiUrl, testSchemaVariable } from './browser/testApi';

// The Ticket 35 browser specs trust these helpers to build the only two body shapes, to tell a submit from a review
// (the paths share a prefix), to refuse a customer payment that leaks a staff field and a staff payment whose figures
// disagree with 5.2, and to read one Order's refund rows: a body helper that sent an amount with a reject, a matcher that
// took the review route for a submit, an expectation that accepted an `openRefund` the open request does not explain, or
// SQL that read another Order's rows would let a real defect pass.

vi.mock('node:child_process', () => ({ execFileSync: vi.fn(), spawn: vi.fn() }));

const schema = 'mw_browser_0123456789ab';
const idA = '3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10';
const omit = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
const refundId = '8d1f7a10-3f0e-4c1a-8b0e-4a519c392f0b';
const tracking = 'MW-7K3Q-92XD';
const sqlOf = (call = 0) => (vi.mocked(execFileSync).mock.calls[call][2] as { input: string }).input;

beforeEach(() => {
  vi.stubEnv(testSchemaVariable, schema);
  vi.stubEnv('TEST_DB_HOST', '127.0.0.1');
  vi.stubEnv('TEST_DB_PORT', '55433');
});
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe('contract', () => {
  it('names the routes by Order id and the Refunds tab query', () => {
    expect(refundRoutes.submit(idA)).toBe(`/api/user/me/orders/${idA}/refund-request`);
    expect(refundRoutes.guestSubmit).toBe('/api/guest-orders/current/refund-request');
    expect(refundRoutes.review(idA)).toBe(`/api/staff/orders/${idA}/refund/review`);
    expect(refundRoutes.tabQuery()).toBe('?refund=PENDING&page=0');
    expect(refundRoutes.tabQuery(3)).toBe('?refund=PENDING&page=3');
  });

  it('keeps the plan copy and fills its templates', () => {
    expect(refundCopy.paid).toBe('Paid (cash on delivery)');
    expect(refundCopy.requestButton).toBe('Request a refund');
    expect(refundCopy.field).toBe('What went wrong?');
    expect(refundCopy.chipRequested).toBe('Refund requested');
    expect(refundCopy.chipApproved('1040.00')).toBe('Refund approved · ৳1,040.00, not sent yet');
    expect(refundCopy.chipRejected).toBe('Refund not approved');
    expect(refundCopy.yourReason('Damaged')).toBe('Your reason: Damaged');
    expect(refundCopy.ourReason('Checked')).toBe('Our reason: Checked');
    expect(refundCopy.earlierRejection('Not enough detail')).toBe('Your earlier request was not approved: Not enough detail');
    expect(refundCopy.tab).toBe('Refunds');
    expect(refundCopy.upTo('1040.00')).toBe('Up to ৳1,040.00');
    expect(refundCopy.atLeast('4.00')).toBe('At least ৳4.00, the excess cash');
    expect(refundCopy.includesExcess('4.00')).toBe('Includes ৳4.00 excess cash');
    expect(refundCopy.rejectOpensExcess('4.00')).toBe('Rejecting opens a separate request for the ৳4.00 excess cash.');
    expect(refundCopy.approveLabel('1030.00')).toBe('Approve ৳1,030.00');
    expect(refundCopy.rejectLabel).toBe('Reject request');
    expect(refundCopy.earlierRequests(2)).toBe('Earlier requests (2)');
    expect(refundCopy.voidUnavailable).toBe('Void isn\'t available while a refund is approved against this cash.');
    expect(refundCopy.ownOrderLine).toBe('Another staff member must decide refunds on your own order.');
    expect(refundCopy.wentThrough).toBe('Your decision went through.');
    expect(refundCopy.stale).toBe(staffOrdersCopy.stale);
    expect(refundCopy.customerStale).toBe('This record changed after you opened it. Reload and try again.');
  });

  it('pins the key orders of the customer payment, its refund and a staff entry', () => {
    expect(customerPaymentKeyOrder).toEqual(['paid', 'canRequestRefund', 'refund']);
    expect(customerRefundKeyOrder).toEqual(['state', 'amount', 'reason', 'decisionReason', 'requestedAt', 'earlierRejectionReason']);
    expect(staffRefundEntryKeyOrder).toEqual([
      'id', 'source', 'state', 'requestedAmount', 'customerReason', 'requestedAt', 'approvedAmount', 'decisionReason',
      'decidedBy', 'decidedAt',
    ]);
  });

  it('adds the Refunds tab as a queue filter with its own copy', () => {
    expect(staffOrdersCopy.tabs.REFUNDS).toBe('Refunds');
    expect(staffOrdersCopy.caption.REFUNDS).toBeTruthy();
    expect(staffOrdersCopy.empty.REFUNDS).toBeTruthy();
  });
});

describe('bodies', () => {
  it('builds a submit body of exactly the reason', () => {
    expect(submitBody({ reason: 'Damaged' })).toEqual({ reason: 'Damaged' });
    expect(Object.keys(submitBody({ reason: 'Damaged' }))).toEqual(['reason']);
  });

  it('builds a review body with the amount for Approve only and always a reason', () => {
    expect(Object.keys(reviewBody({ version: 4, outcome: 'APPROVE', amount: '10.00', reason: 'Checked' })))
      .toEqual(['version', 'outcome', 'amount', 'reason']);
    expect(Object.keys(reviewBody({ version: 4, outcome: 'REJECT', reason: 'Not eligible' }))).toEqual(['version', 'outcome', 'reason']);
    expect(() => reviewBody({ version: 4, outcome: 'REJECT', amount: '10.00', reason: 'Not eligible' })).toThrow();
  });

  it('draws synthetic reasons that differ per call and carry no personal data', () => {
    expect(syntheticRefundReason()).not.toBe(syntheticRefundReason());
    expect(syntheticDecisionReason()).not.toBe(syntheticDecisionReason());
    expect(syntheticRefundReason()).toMatch(/^Synthetic: /);
    expect(syntheticDecisionReason()).toMatch(/^Synthetic: /);
  });

  it('refuses a log-secret amount with fewer than three integer digits', () => {
    expect(logSecretAmount('267.25')).toBe('267.25');
    expect(logSecretAmount('100.00')).toBe('100.00');
    for (const small of ['99.99', '36.25', '4.00', '0.01']) expect(() => logSecretAmount(small), small).toThrow();
  });
});

describe('request matchers', () => {
  const at = (path: string, origin = apiUrl) => new URL(path, origin);

  it('tells an account or guest submit from a review and from other POSTs', () => {
    expect(isRefundSubmitRequest(at(refundRoutes.submit(idA)), 'POST')).toBe(true);
    expect(isRefundSubmitRequest(at(refundRoutes.guestSubmit), 'POST')).toBe(true);
    expect(isRefundSubmitRequest(at(refundRoutes.review(idA)), 'POST')).toBe(false);
    expect(isRefundSubmitRequest(at(refundRoutes.submit(idA)), 'GET')).toBe(false);
    expect(isRefundSubmitRequest(at(`/api/user/me/orders/${idA}`), 'POST')).toBe(false);
    expect(isRefundSubmitRequest(at(refundRoutes.submit(idA), 'http://localhost:3115'), 'POST')).toBe(false);
    expect(isRefundReviewRequest(at(refundRoutes.review(idA)), 'POST')).toBe(true);
    expect(isRefundReviewRequest(at(refundRoutes.submit(idA)), 'POST')).toBe(false);
    expect(isRefundReviewRequest(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(false);
    expect(isRefundReviewRequest(at(refundRoutes.review(idA)), 'GET')).toBe(false);
  });
});

describe('API clients', () => {
  it('sends JSON bodies as given, the tab by page and the raw call as written', async () => {
    const call = vi.fn().mockResolvedValue({ status: () => 200 });
    const api = refundApi({ call } as unknown as ApiSession);
    const json = { 'Content-Type': 'application/json' };
    await api.submit(idA, submitBody({ reason: 'Damaged' }));
    await api.review(idA, reviewBody({ version: 3, outcome: 'APPROVE', amount: '10.00', reason: 'Checked' }));
    await api.tab();
    await api.tab(2);
    await api.raw('POST', refundRoutes.submit(idA), 'reason=x', { 'Content-Type': 'text/plain' }, null);
    expect(call.mock.calls).toEqual([
      ['POST', `/api/user/me/orders/${idA}/refund-request`, { data: '{"reason":"Damaged"}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/refund/review`,
        { data: '{"version":3,"outcome":"APPROVE","amount":"10.00","reason":"Checked"}', headers: json }],
      ['GET', '/api/staff/orders?refund=PENDING&page=0'],
      ['GET', '/api/staff/orders?refund=PENDING&page=2'],
      ['POST', `/api/user/me/orders/${idA}/refund-request`, { data: 'reason=x', headers: { 'Content-Type': 'text/plain' }, token: null }],
    ]);
  });

  it('exposes the guest submit and the Refunds tab lookup', () => {
    expect(typeof guestRefundApi({} as never).submit).toBe('function');
    expect(typeof findRefund).toBe('function');
  });
});

describe('expectCustomerPayment', () => {
  const refund = (overrides: Record<string, unknown> = {}) => ({
    state: 'REQUESTED', amount: null, reason: 'Damaged', decisionReason: null, requestedAt: '2026-12-13T05:00:00.123456Z',
    earlierRejectionReason: null, ...overrides,
  });
  const payment = (overrides: Record<string, unknown> = {}) => ({
    paid: '1040.00', canRequestRefund: false, refund: refund(), ...overrides,
  });

  it('accepts an unpaid Order, a paid Order with the button and each refund state', () => {
    expect(expectCustomerPayment({ paid: null, canRequestRefund: false, refund: null }, { paid: null, canRequestRefund: false }).paid)
      .toBeNull();
    expect(() => expectCustomerPayment({ paid: '1040.00', canRequestRefund: true, refund: null },
      { paid: '1040.00', canRequestRefund: true })).not.toThrow();
    expect(() => expectCustomerPayment(payment(), { paid: '1040.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason: 'Damaged' } }))
      .not.toThrow();
    expect(() => expectCustomerPayment(payment({ refund: refund({ state: 'APPROVED', amount: '1030.00' }) }),
      { paid: '1040.00', canRequestRefund: false, refund: { state: 'APPROVED', amount: '1030.00', reason: 'Damaged' } })).not.toThrow();
    expect(() => expectCustomerPayment(payment({ canRequestRefund: true, refund: refund({ state: 'REJECTED', decisionReason: 'No' }) }),
      { paid: '1040.00', canRequestRefund: true, refund: { state: 'REJECTED', decisionReason: 'No' } })).not.toThrow();
    expect(() => expectCustomerPayment(payment({ paid: null, refund: refund({ state: 'REJECTED', decisionReason: 'No' }) }),
      { paid: null, canRequestRefund: false, refund: { state: 'REJECTED', decisionReason: 'No' } }), 'a request that outlived a void').not.toThrow();
  });

  it('accepts the earlier rejection only beside REQUESTED with no customer reason (Q22)', () => {
    const excess = refund({ reason: null, earlierRejectionReason: 'Not enough detail' });
    expect(() => expectCustomerPayment(payment({ refund: excess }), {
      paid: '1040.00', canRequestRefund: false,
      refund: { state: 'REQUESTED', reason: null, earlierRejectionReason: 'Not enough detail' },
    })).not.toThrow();
    expect(() => expectCustomerPayment(payment({ refund: excess }), { paid: '1040.00', canRequestRefund: false,
      refund: { state: 'REQUESTED', reason: null } }), 'the expected earlier reason defaults to null').toThrow();
    for (const bad of [refund({ earlierRejectionReason: 'x' }), refund({ reason: null, state: 'REJECTED', decisionReason: 'No', earlierRejectionReason: 'x' })]) {
      expect(() => expectCustomerPayment(payment({ refund: bad }), { paid: '1040.00', canRequestRefund: false, refund: { state: 'REQUESTED' } })).toThrow();
    }
  });

  it('refuses an id, an actor or a source anywhere, and other shapes', () => {
    const wants = { paid: '1040.00', canRequestRefund: false, refund: { state: 'REQUESTED' as const, reason: 'Damaged' } };
    expect(() => expectCustomerPayment(payment(), wants)).not.toThrow();
    for (const [what, body] of [
      ['an id under the payment', { id: refundId, ...payment() }],
      ['an id under the refund', payment({ refund: { id: refundId, ...refund() } })],
      ['an actor', payment({ refund: { ...refund(), decidedBy: 'moderator.m' } })],
      ['a source', payment({ refund: { ...refund(), source: 'CUSTOMER' } })],
      ['a missing earlierRejectionReason', payment({ refund: omit(refund(), 'earlierRejectionReason') })],
      ['another key order', payment({ refund: { requestedAt: '2026-12-13T05:00:00Z', ...omit(refund(), 'requestedAt') } })],
      ['a non-boolean canRequestRefund', payment({ canRequestRefund: 'no' })],
      ['a paid without cents', payment({ paid: '1040' })],
      ['an unknown state', payment({ refund: refund({ state: 'WITHDRAWN' }) })],
      ['an approved state without an amount', payment({ refund: refund({ state: 'APPROVED' }) })],
      ['an amount above paid', payment({ refund: refund({ state: 'APPROVED', amount: '1040.01' }) })],
      ['a rejection without a reason', payment({ refund: refund({ state: 'REJECTED' }) })],
      ['a reason with a REQUESTED decision', payment({ refund: refund({ decisionReason: 'No' }) })],
      ['a button beside an open request', payment({ canRequestRefund: true })],
      ['a button without money paid', payment({ paid: null, canRequestRefund: true, refund: null })],
      ['a requestedAt without Z', payment({ refund: refund({ requestedAt: '2026-12-13T05:00:00' }) })],
      ['a blank reason', payment({ refund: refund({ reason: '  ' }) })],
    ] as [string, unknown][]) {
      expect(() => expectCustomerPayment(body, wants), what).toThrow();
    }
  });

  it('holds the answer to the expectation and names the field, never a value', () => {
    for (const wants of [
      { paid: '1.00', canRequestRefund: false, refund: { state: 'REQUESTED' as const, reason: 'Damaged' } },
      { paid: '1040.00', canRequestRefund: true, refund: { state: 'REQUESTED' as const, reason: 'Damaged' } },
      { paid: '1040.00', canRequestRefund: false },
      { paid: '1040.00', canRequestRefund: false, refund: { state: 'APPROVED' as const, amount: '1.00' } },
      { paid: '1040.00', canRequestRefund: false, refund: { state: 'REQUESTED' as const, reason: 'Other' } },
      { paid: '1040.00', canRequestRefund: false, refund: { state: 'REQUESTED' as const, reason: 'Damaged', requestedAt: '2026-12-13T05:00:01Z' } },
    ]) {
      let message = '';
      try {
        expectCustomerPayment(payment(), wants);
      } catch (error) {
        message = String(error);
      }
      expect(message, JSON.stringify(wants)).toMatch(/the expected|no refund is expected/);
      expect(message).not.toContain('Damaged');
    }
    expect(() => expectCustomerPayment(payment(), { paid: '1040.00', canRequestRefund: false,
      refund: { state: 'REQUESTED', reason: 'Damaged', requestedAt: '2026-12-13T05:00:00.123456Z' } })).not.toThrow();
  });
});

describe('expectStaffRefunds and expectPayment', () => {
  const entry = (overrides: Record<string, unknown> = {}) => ({
    id: refundId, source: 'CUSTOMER', state: 'PENDING_REVIEW', requestedAmount: '1040.00', customerReason: 'Damaged',
    requestedAt: '2026-12-13T05:00:00.123456Z', approvedAmount: null, decisionReason: null, decidedBy: null, decidedAt: null,
    ...overrides,
  });
  const approved = (overrides: Record<string, unknown> = {}) => entry({
    state: 'APPROVED', approvedAmount: '1030.00', decisionReason: 'Checked', decidedBy: 'moderator.m',
    decidedAt: '2026-12-13T05:10:00Z', ...overrides,
  });
  const base = {
    method: 'COD', state: 'COLLECTED', payable: '1040.00', collected: '1040.00', excess: '0.00',
    collections: [{
      amount: '1040.00', collectedAt: '2026-12-13T04:00:00Z', recordedAt: '2026-12-13T04:05:00.000001Z', actor: 'moderator.m',
      note: null, voidedAt: null, voidedBy: null, voidReason: null,
    }],
  };
  const payment = (overrides: Record<string, unknown> = {}) => ({
    ...structuredClone(base), refunded: '0.00', openRefund: '1040.00', refundable: '0.00', minApproval: '0.01', ownOrder: false,
    refunds: [entry()], ...overrides,
  });
  const collected = { state: 'COLLECTED' as const, collected: '1040.00', entries: 1 };
  const pending = { openRefund: '1040.00', refundable: '0.00', refunds: [{ source: 'CUSTOMER' as const, state: 'PENDING_REVIEW' as const }] };

  it('accepts the shapes of the plan and holds the figures to 5.2', () => {
    expect(expectStaffRefunds(payment() as never, pending)).toHaveLength(1);
    expect(() => expectPayment(payment(), '1040.00', { ...collected, refund: refundCheck(pending) })).not.toThrow();
    expect(() => expectStaffRefunds(payment({ openRefund: '1030.00', refundable: '10.00', minApproval: null, refunds: [approved()] }) as never, {
      openRefund: '1030.00', refundable: '10.00', minApproval: null,
      refunds: [{ source: 'CUSTOMER', state: 'APPROVED', approvedAmount: '1030.00', decisionReason: 'Checked', decidedBy: 'moderator.m' }],
    }), 'an approval of part of the money').not.toThrow();
    expect(() => expectStaffRefunds(payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null, refunds: [] }) as never, {
      refundable: '1040.00',
    }), 'no request: all collected cash is refundable').not.toThrow();
    expect(() => expectStaffRefunds(payment({ ownOrder: true }) as never, { ...pending, ownOrder: true })).not.toThrow();
  });

  it('refuses an inconsistent payment, each rule of A7', () => {
    for (const [what, body] of [
      ['an openRefund the request does not explain', payment({ openRefund: '1.00', refundable: '1039.00' })],
      ['a refundable that is not max(0, C - R - O)', payment({ refundable: '10.00' })],
      ['a minApproval without a pending request', payment({ openRefund: '0.00', refundable: '1040.00', refunds: [] })],
      ['no minApproval with a pending request', payment({ minApproval: null })],
      ['a minApproval of 0.00', payment({ minApproval: '0.00' })],
      ['a minApproval above the cap', payment({ minApproval: '1040.01' })],
      ['a floor that is not the excess', payment({ minApproval: '4.00' })],
      ['a non-boolean ownOrder', payment({ ownOrder: 'no' })],
      ['a missing ownOrder', payment({ ownOrder: undefined })],
      ['two open requests', payment({ refunds: [entry(), entry({ id: idA, requestedAt: '2026-12-13T05:01:00Z' })] })],
      ['a decided entry without a decider time', payment({ refunds: [approved({ decidedAt: null })] })],
      ['a pending entry with a decision reason', payment({ refunds: [entry({ decisionReason: 'x' })] })],
      ['an approved entry without an amount', payment({ refunds: [approved({ approvedAmount: null })] })],
      ['a rejected entry without a reason', payment({ refunds: [entry({ state: 'REJECTED', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' })] })],
      ['a customer entry without a reason', payment({ refunds: [entry({ customerReason: null })] })],
      ['an excess entry with a customer reason', payment({ refunds: [entry({ source: 'COLLECTION_EXCESS' })] })],
      ['a withdrawn customer entry', payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null,
        refunds: [entry({ state: 'WITHDRAWN', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' })] })],
      ['an entry key out of order', payment({ refunds: [{ state: 'PENDING_REVIEW', ...omit(entry(), 'state') }] })],
      ['a zero amount', payment({ refunds: [entry({ requestedAmount: '0.00' })] })],
      ['entries out of time order', payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null, refunds: [
        entry({ state: 'REJECTED', decisionReason: 'No', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' }),
        entry({ id: idA, requestedAt: '2026-12-13T04:00:00Z', state: 'REJECTED', decisionReason: 'No', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' }),
      ] })],
    ] as [string, unknown][]) {
      expect(() => expectStaffRefunds(body as never, { ...pending, minApproval: undefined }), what).toThrow();
    }
  });

  it('accepts a floor equal to the excess for a customer request, and refuses it for an excess request', () => {
    const over = payment({
      collected: '1100.00', excess: '60.00', openRefund: '1040.00', refundable: '60.00', minApproval: '60.00',
      collections: [{ ...base.collections[0], amount: '1100.00', note: 'More' }],
    });
    expect(() => expectStaffRefunds(over as never, { openRefund: '1040.00', refundable: '60.00', minApproval: '60.00',
      refunds: [{ source: 'CUSTOMER', state: 'PENDING_REVIEW' }] })).not.toThrow();
    const excessEntry = entry({ source: 'COLLECTION_EXCESS', requestedAmount: '60.00', customerReason: null });
    expect(() => expectStaffRefunds({ ...over, openRefund: '60.00', refundable: '1040.00', refunds: [excessEntry] } as never, {
      openRefund: '60.00', refundable: '1040.00', minApproval: '60.00', refunds: [{ source: 'COLLECTION_EXCESS', state: 'PENDING_REVIEW' }],
    }), 'a floor on an excess request').toThrow();
  });

  it('holds the answer to the expectation and defaults to no refund, not an own Order and no entries', () => {
    const none = payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null, refunds: [] });
    expect(expectStaffRefunds(none as never, { refundable: '1040.00' })).toEqual([]);
    for (const wants of [
      { ...pending, refunded: '1.00' }, { ...pending, openRefund: '1.00' }, { ...pending, refundable: '5.00' },
      { ...pending, minApproval: null }, { ...pending, ownOrder: true }, { ...pending, refunds: [] },
      { ...pending, refunds: [{ source: 'COLLECTION_EXCESS' as const, state: 'PENDING_REVIEW' as const }] },
      { ...pending, refunds: [{ source: 'CUSTOMER' as const, state: 'PENDING_REVIEW' as const, requestedAmount: '1.00' }] },
      { ...pending, refunds: [{ source: 'CUSTOMER' as const, state: 'PENDING_REVIEW' as const, customerReason: 'Other' }] },
      { ...pending, refunds: [{ source: 'CUSTOMER' as const, state: 'PENDING_REVIEW' as const, decidedBy: 'moderator.m' }] },
    ]) {
      let message = '';
      try {
        expectStaffRefunds(payment() as never, wants);
      } catch (error) {
        message = String(error);
      }
      expect(message, JSON.stringify(wants)).toMatch(/the expected|refund 0 expected/);
      expect(message).not.toContain('Damaged');
    }
  });

  it('derives the expectation after a record: none for an exact amount, an excess request above it', () => {
    expect(afterRecord('1040.00', '1040.00')).toEqual({ refundable: '1040.00', minApproval: null, refunds: [] });
    expect(afterRecord('1040.00', '900.00')).toEqual({ refundable: '900.00', minApproval: null, refunds: [] });
    expect(afterRecord('1040.00', '1044.00')).toEqual({
      openRefund: '4.00', refundable: '1040.00', minApproval: '0.01',
      refunds: [{ source: 'COLLECTION_EXCESS', state: 'PENDING_REVIEW', requestedAmount: '4.00', customerReason: null }],
    });
    const exact = collectedPaymentExpectation('1040.00', '1040.00', 'moderator.m');
    expect(exact).toMatchObject({ state: 'COLLECTED', collected: '1040.00', excess: '0.00', entries: 1, active: { amount: '1040.00' } });
    expect(typeof exact.refund).toBe('function');
    const noRequest = payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null, refunds: [] });
    expect(() => expectPayment(noRequest, '1040.00', exact)).not.toThrow();
    expect(() => expectPayment(payment(), '1040.00', exact), 'a customer request the default does not expect').toThrow();
  });
});

describe('SQL readers', () => {
  it('reads the refund rows of one Order, oldest first, without reason text', () => {
    const rows = [{
      id: refundId, state: 'APPROVED', source: 'CUSTOMER', requestedAmount: '1040.00', approvedAmount: '1030.00',
      customerReasonLength: 31, decisionReasonLength: 28, decidedBy: 'moderator.m', requestedAt: '2026-12-13T05:00:00.123456Z',
      orderVersion: 6, decidedOrderVersion: 7,
    }];
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(rows));
    expect(refundRows(tracking)).toEqual(rows);
    const sql = sqlOf();
    expect(sql).toContain(`${schema}.refund_requests r`);
    expect(sql).toContain(`tracking_number = '${tracking}'`);
    expect(sql).toContain('ORDER BY r.order_version, r.requested_at');
    expect(sql).toContain('char_length(r.customer_reason)');
    expect(sql).not.toMatch(/'customerReason', r\.customer_reason\b|'decisionReason', r\.decision_reason\b/);
  });

  it('counts the refund rows of the schema', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('7');
    expect(refundRowTotal()).toBe(7);
    expect(sqlOf()).toContain(`${schema}.refund_requests`);
    expect(sqlOf()).not.toContain('tracking_number');
  });

  it('reads the refund outbox rows of one Order and counts them by type', () => {
    const rows = [
      { type: 'REFUND_APPROVED', refundRequestId: refundId }, { type: 'REFUND_REQUESTED', refundRequestId: refundId },
      { type: 'REFUND_REQUESTED', refundRequestId: idA },
    ];
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(rows)).mockReturnValueOnce(JSON.stringify(rows));
    expect(outboxRefundEvents(tracking)).toEqual(rows);
    const sql = sqlOf(0);
    expect(sql).toContain(`${schema}.outbox_events e`);
    expect(sql).toContain('e.refund_request_id IS NOT NULL');
    expect(sql).toContain(`tracking_number = '${tracking}'`);
    expect(refundEventCounts(tracking)).toEqual({ REFUND_APPROVED: 1, REFUND_REQUESTED: 2 });
  });

  it('refuses a value that is not a Tracking Number before it reaches SQL', () => {
    expect(() => refundRows("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow();
    expect(() => outboxRefundEvents('not a tracking number')).toThrow();
    expect(vi.mocked(execFileSync)).not.toHaveBeenCalled();
  });
});
