import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectPayment } from './browser/codCollectionSupport';
import {
  afterRecord, approvalFloorUnits, approvedEntry, collectedPaymentExpectation, completedEntry, expectCustomerPayment,
  expectStaffRefunds, isRefundRecordRequest, isRefundReviewRequest, isRefundSubmitRequest, moveCollectionBack, recordedRows,
  recordedTotal, refundCheck, refundedPaymentExpectation, refundRoutes, refundRows, refundRowTotal,
} from './browser/refundSupport';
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
    // Ticket 36: a record is neither a review nor a submit, and no other path or origin is a record.
    expect(isRefundRecordRequest(at(refundRoutes.record(idA)), 'POST')).toBe(true);
    expect(isRefundRecordRequest(at(refundRoutes.record(idA)), 'GET')).toBe(false);
    expect(isRefundRecordRequest(at(refundRoutes.review(idA)), 'POST')).toBe(false);
    expect(isRefundRecordRequest(at(refundRoutes.submit(idA)), 'POST')).toBe(false);
    expect(isRefundRecordRequest(at(`/api/staff/orders/${idA}/collection`), 'POST')).toBe(false);
    expect(isRefundRecordRequest(at(`/api/staff/orders/${idA}/refund/record/extra`), 'POST')).toBe(false);
    expect(isRefundRecordRequest(at(refundRoutes.record(idA), 'http://localhost:3115'), 'POST')).toBe(false);
    expect(isRefundReviewRequest(at(refundRoutes.record(idA)), 'POST')).toBe(false);
    expect(isRefundSubmitRequest(at(refundRoutes.record(idA)), 'POST')).toBe(false);
  });
});

describe('expectCustomerPayment', () => {
  const refund = (overrides: Record<string, unknown> = {}) => ({
    state: 'REQUESTED', amount: null, reason: 'Damaged', decisionReason: null, requestedAt: '2026-12-13T05:00:00.123456Z',
    earlierRejectionReason: null, refundedOn: null, ...overrides,
  });
  const payment = (overrides: Record<string, unknown> = {}) => ({
    paid: '1040.00', refunded: '0.00', canRequestRefund: false, refund: refund(), ...overrides,
  });
  /** A recorded Refund of `amount`: `REFUNDED` with the money date, `refunded` the sum. */
  const refunded = (amount: string, overrides: Record<string, unknown> = {}) => payment({
    refunded: amount, canRequestRefund: true,
    refund: refund({ state: 'REFUNDED', amount, refundedOn: '2026-12-13' }), ...overrides,
  });

  it('refuses a recorded Refund that breaks A4, and one the expectation does not name', () => {
    const wants = { paid: '1040.00', refunded: '200.00', canRequestRefund: true,
      refund: { state: 'REFUNDED' as const, amount: '200.00', refundedOn: '2026-12-13', reason: 'Damaged' } };
    // Each row names the check that must refuse it, so a later check cannot stand in for it.
    for (const [what, body, check] of [
      ['REFUNDED without a money date', refunded('200.00', { refund: refund({ state: 'REFUNDED', amount: '200.00' }) }),
        /refundedOn exactly for REFUNDED/],
      ['a money date that is not a date', refunded('200.00', { refund: refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '13 Dec' }) }),
        /refundedOn is a date/],
      ['REFUNDED without an amount', refunded('200.00', { refund: refund({ state: 'REFUNDED', refundedOn: '2026-12-13' }) }),
        /exactly with an amount/],
      ['a Refund above refunded', refunded('200.00', { refund: refund({ state: 'REFUNDED', amount: '200.01', refundedOn: '2026-12-13' }) }),
        /within the money it draws on/],
      ['REFUNDED with nothing refunded', refunded('0.00', { refund: refund({ state: 'REFUNDED', amount: '0.00', refundedOn: '2026-12-13' }) }),
        /means money was refunded/],
      ['refunded above paid', refunded('1040.01', { refund: refund({ state: 'REFUNDED', amount: '1040.01', refundedOn: '2026-12-13' }) }),
        /refunded is within paid/],
      ['refunded without paid', payment({ paid: null, refunded: '1.00' }), /refunded is within paid/],
      ['an approval above what is left', payment({ refunded: '200.00', refund: refund({ state: 'APPROVED', amount: '840.01' }) }),
        /within the money it draws on/],
      ['a button with nothing left to return', refunded('1040.00', { refund: refund({ state: 'REFUNDED', amount: '1040.00', refundedOn: '2026-12-13' }) }),
        /the button is offered only/],
      ['a refunded without cents', refunded('200'), /refunded is a money string/],
      ['the reference under the refund', refunded('200.00', {
        refund: { ...refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13' }), reference: 'Ref' } }),
        /no staff-side key/],
    ] as [string, unknown, RegExp][]) {
      expect(() => expectCustomerPayment(body, wants), what).toThrow(check);
    }
    // The accepted recorded Refunds.
    expect(() => expectCustomerPayment(refunded('200.00'), wants)).not.toThrow();
    expect(() => expectCustomerPayment(refunded('1040.00', { canRequestRefund: false }),
      { ...wants, refunded: '1040.00', canRequestRefund: false, refund: { ...wants.refund, amount: '1040.00' } }),
    'everything refunded: no button').not.toThrow();
    // A second request after a Refund: REQUESTED beside a non-zero refunded; APPROVED within what is left.
    expect(() => expectCustomerPayment(payment({ refunded: '200.00' }),
      { paid: '1040.00', refunded: '200.00', canRequestRefund: false, refund: { state: 'REQUESTED', reason: 'Damaged' } })).not.toThrow();
    expect(() => expectCustomerPayment(payment({ refunded: '200.00', refund: refund({ state: 'APPROVED', amount: '840.00' }) }),
      { paid: '1040.00', refunded: '200.00', canRequestRefund: false, refund: { state: 'APPROVED', amount: '840.00', reason: 'Damaged' } }))
      .not.toThrow();
    expect(() => expectCustomerPayment(refunded('200.00'), { ...wants, refunded: '0.00' }), 'the refunded sum is held').toThrow();
    expect(() => expectCustomerPayment(refunded('200.00'), { ...wants, refund: { ...wants.refund, refundedOn: '2026-12-12' } }),
      'the money date is held').toThrow();
    expect(() => expectCustomerPayment(refunded('200.00'), { ...wants, refund: { state: 'REFUNDED', amount: '200.00', reason: 'Damaged' } }),
      'a REFUNDED answer needs its date named').toThrow();
    expect(() => expectCustomerPayment(refunded('200.00'), { ...wants, refund: { ...wants.refund, amount: '199.00' } }),
      'the Refund amount is held').toThrow();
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
    for (const [what, body, check] of [
      ['an id under the payment', { id: refundId, ...payment() }, /customer payment keys in order/],
      ['an actor', payment({ refund: { ...refund(), decidedBy: 'moderator.m' } }), /no staff-side key/],
      ['another key order', payment({ refund: { requestedAt: '2026-12-13T05:00:00Z', ...omit(refund(), 'requestedAt') } }),
        /customer refund keys in order/],
      ['a non-boolean canRequestRefund', payment({ canRequestRefund: 'no' }), /canRequestRefund is a boolean/],
      ['a paid without cents', payment({ paid: '1040' }), /paid is a money string/],
      ['an unknown state', payment({ refund: refund({ state: 'WITHDRAWN' }) }), /the refund state is known/],
      ['an approved state without an amount', payment({ refund: refund({ state: 'APPROVED' }) }), /exactly with an amount/],
      ['a rejection without a reason', payment({ refund: refund({ state: 'REJECTED' }) }), /decisionReason exactly for REJECTED/],
      ['a button beside an open request', payment({ canRequestRefund: true }), /the button is offered only/],
      ['a requestedAt without Z', payment({ refund: refund({ requestedAt: '2026-12-13T05:00:00' }) }), /requestedAt is a UTC instant/],
      ['a blank reason', payment({ refund: refund({ reason: '  ' }) }), /reason is null or 1-500 characters/],
    ] as [string, unknown, RegExp][]) {
      expect(() => expectCustomerPayment(body, wants), what).toThrow(check);
    }
    // The accepted states: unpaid, paid with the button, and each refund state.
    expect(expectCustomerPayment({ paid: null, refunded: '0.00', canRequestRefund: false, refund: null },
      { paid: null, canRequestRefund: false }).paid).toBeNull();
    expect(() => expectCustomerPayment({ paid: '1040.00', refunded: '0.00', canRequestRefund: true, refund: null },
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
    refund: null, ...overrides,
  });
  const approved = (overrides: Record<string, unknown> = {}) => entry({
    state: 'APPROVED', approvedAmount: '1030.00', decisionReason: 'Checked', decidedBy: 'moderator.m',
    decidedAt: '2026-12-13T05:10:00Z', ...overrides,
  });
  const evidence = (overrides: Record<string, unknown> = {}) => ({
    amount: '200.00', refundedOn: '2026-12-13', reference: 'Cash receipt 0142', note: null, recordedBy: 'moderator.m',
    recordedAt: '2026-12-13T06:00:00.123456Z', ...overrides,
  });
  const completed = (overrides: Record<string, unknown> = {}) => approved({
    state: 'COMPLETED', approvedAmount: '200.00', refund: evidence(), ...overrides,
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

  it('refuses an inconsistent payment, each rule of A7', () => {
    for (const [what, body, check] of [
      ['an openRefund the request does not explain', payment({ openRefund: '1.00', refundable: '1039.00' }), /openRefund follows/],
      ['a refundable that is not max(0, C - R - O)', payment({ refundable: '10.00' }), /refundable is max/],
      ['no minApproval with a pending request', payment({ minApproval: null }), /minApproval is null exactly/],
      ['an approval with a floor above the A5 value',
        payment({ openRefund: '1030.00', refundable: '10.00', minApproval: '4.00', refunds: [approved()] }), /minApproval of an approval/],
      ['a minApproval of 0.00', payment({ minApproval: '0.00' }), /between 0\.01 and the cap/],
      ['a minApproval above the cap', payment({ minApproval: '1040.01' }), /between 0\.01 and the cap/],
      ['a floor that is not the excess', payment({ minApproval: '4.00' }), /0\.01 unless a customer request/],
      ['a non-boolean ownOrder', payment({ ownOrder: 'no' }), /ownOrder is a boolean/],
      ['two open requests', payment({ refunds: [entry(), entry({ id: idA, requestedAt: '2026-12-13T05:01:00Z' })] }),
        /at most one open refund/],
      ['a decided entry without a decider time', payment({ refunds: [approved({ decidedAt: null })] }), /decidedAt exactly when/],
      ['a pending entry with a decision reason', payment({ refunds: [entry({ decisionReason: 'x' })] }), /decisionReason exactly when/],
      ['an approved entry without an amount', payment({ refunds: [approved({ approvedAmount: null })] }), /approvedAmount exactly when/],
      ['a rejected entry without a reason',
        payment({ refunds: [entry({ state: 'REJECTED', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' })] }),
        /decisionReason exactly when/],
      ['a customer entry without a reason', payment({ refunds: [entry({ customerReason: null })] }), /customerReason only for CUSTOMER/],
      ['a withdrawn customer entry', payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null,
        refunds: [entry({ state: 'WITHDRAWN', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' })] }), /only an excess request is withdrawn/],
      ['an entry key out of order', payment({ refunds: [{ state: 'PENDING_REVIEW', ...omit(entry(), 'state') }] }),
        /refund 0 keys in order/],
      ['a zero amount', payment({ refunds: [entry({ requestedAmount: '0.00' })] }), /requestedAmount is positive/],
      ['entries out of time order', payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null, refunds: [
        entry({ state: 'REJECTED', decisionReason: 'No', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' }),
        entry({ id: idA, requestedAt: '2026-12-13T04:00:00Z', state: 'REJECTED', decisionReason: 'No', decidedAt: '2026-12-13T05:10:00Z', decidedBy: 'a' }),
      ] }), /refund 1 follows refund 0/],
    ] as [string, unknown, RegExp][]) {
      expect(() => expectStaffRefunds(body as never, { ...pending, minApproval: undefined }), what).toThrow(check);
    }
    // The accepted shapes of the plan.
    expect(expectStaffRefunds(payment() as never, pending)).toHaveLength(1);
    expect(() => expectPayment(payment(), '1040.00', { ...collected, refund: refundCheck(pending) })).not.toThrow();
    expect(() => expectStaffRefunds(payment({ openRefund: '1030.00', refundable: '10.00', minApproval: '0.01', refunds: [approved()] }) as never, {
      openRefund: '1030.00', refundable: '10.00', minApproval: '0.01',
      refunds: [{ source: 'CUSTOMER', state: 'APPROVED', approvedAmount: '1030.00', decisionReason: 'Checked', decidedBy: 'moderator.m' }],
    }), 'an approval of part of the money carries the floor 0.01 (Ticket 36 A5)').not.toThrow();
    expect(() => expectStaffRefunds(payment({ openRefund: '1030.00', refundable: '10.00', refunds: [approved()] }) as never, {
      openRefund: '1030.00', refundable: '10.00', refunds: [{ source: 'CUSTOMER', state: 'APPROVED' }],
    }), 'the floor defaults to the A5 value while approved').not.toThrow();
    expect(() => expectStaffRefunds(payment({ openRefund: '0.00', refundable: '1040.00', minApproval: null, refunds: [] }) as never, {
      refundable: '1040.00',
    }), 'no request: all collected cash is refundable').not.toThrow();
    expect(() => expectStaffRefunds(payment({ ownOrder: true }) as never, { ...pending, ownOrder: true })).not.toThrow();
    // A floor equal to the unreturned excess is allowed on a customer request only.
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

  describe('a recorded Refund (Ticket 36)', () => {
    const done = {
      source: 'CUSTOMER' as const, state: 'COMPLETED' as const, requestedAmount: '1040.00', approvedAmount: '200.00',
      decisionReason: 'Checked', decidedBy: 'moderator.m',
      refund: { amount: '200.00', refundedOn: '2026-12-13', reference: 'Cash receipt 0142', note: null, recordedBy: 'moderator.m' },
    };
    const after = (overrides: Record<string, unknown> = {}) => payment({
      refunded: '200.00', openRefund: '0.00', refundable: '840.00', minApproval: null, refunds: [completed()], ...overrides,
    });
    const second = (overrides: Record<string, unknown> = {}) => approved({
      id: idA, requestedAmount: '840.00', approvedAmount: '300.00', requestedAt: '2026-12-13T07:00:00Z',
      decidedAt: '2026-12-13T07:10:00Z', ...overrides,
    });
    const oneDone = { refundable: '840.00', minApproval: null, refunds: [done] };

    it('computes the approval floor from the unreturned excess and the approved amount, any source (A5)', () => {
      expect(approvalFloorUnits(0n, 0n, 100_00n)).toBe(1n);
      expect(approvalFloorUnits(4_00n, 0n, 1040_00n)).toBe(4_00n);
      expect(approvalFloorUnits(60_00n, 20_00n, 100_00n)).toBe(40_00n);
      expect(approvalFloorUnits(60_00n, 200_00n, 100_00n), 'a Refund above the excess returns all of it').toBe(1n);
      expect(approvalFloorUnits(60_00n, 0n, 30_00n), 'never above the approval').toBe(30_00n);
      expect(approvalFloorUnits(60_00n, 0n, 1n)).toBe(1n);
      const over = {
        collected: '1100.00', excess: '60.00', collections: [{ ...base.collections[0], amount: '1100.00', note: 'More' }],
      };
      const small = completed({ approvedAmount: '20.00', requestedAmount: '60.00', source: 'COLLECTION_EXCESS', customerReason: null,
        refund: evidence({ amount: '20.00' }) });
      const open = approved({ id: idA, source: 'COLLECTION_EXCESS', customerReason: null, requestedAmount: '1100.00',
        approvedAmount: '100.00', requestedAt: '2026-12-13T07:00:00Z', decidedAt: '2026-12-13T07:10:00Z' });
      const body = payment({
        ...over, refunded: '20.00', openRefund: '100.00', refundable: '980.00', minApproval: '40.00', refunds: [small, open],
      });
      expect(() => expectStaffRefunds(body as never, {
        openRefund: '100.00', refundable: '980.00',
        refunds: [{ source: 'COLLECTION_EXCESS', state: 'COMPLETED', refund: { amount: '20.00' } },
          { source: 'COLLECTION_EXCESS', state: 'APPROVED' }],
      }), 'the default floor is 40.00 here').not.toThrow();
      expect(() => expectStaffRefunds({ ...body, minApproval: '60.00' } as never, {
        openRefund: '100.00', refundable: '980.00', minApproval: '60.00',
        refunds: [{ source: 'COLLECTION_EXCESS', state: 'COMPLETED', refund: { amount: '20.00' } },
          { source: 'COLLECTION_EXCESS', state: 'APPROVED' }],
      }), 'the excess is reduced by what was refunded').toThrow();
    });

    it('refuses a completed entry that breaks A5, each rule', () => {
      for (const [what, body, check] of [
        ['refunded that is not the sum', after({ refunded: '199.99', refundable: '840.01' }), /refunded is the sum/],
        ['refunded above collected', after({ refunded: '1040.01', refundable: '0.00', refunds: [completed({
          approvedAmount: '1040.01', refund: evidence({ amount: '1040.01' }) })] }), /refunded is within collected/],
        ['a Refund above its approval', after({ refunds: [completed({ refund: evidence({ amount: '200.01' }) })], refunded: '200.01',
          refundable: '839.99' }), /positive and within its approval/],
        ['a zero Refund', after({ refunds: [completed({ refund: evidence({ amount: '0.00' }) })], refunded: '0.00', refundable: '1040.00' }),
          /positive and within its approval/],
        ['a COMPLETED entry without evidence', after({ refunds: [completed({ refund: null })] }), /evidence exactly when COMPLETED/],
        ['a COMPLETED entry without an approved amount', after({ refunds: [completed({ approvedAmount: null })] }),
          /approvedAmount exactly when/],
        ['a money date after the day it was recorded', after({ refunds: [completed({ refund: evidence({ refundedOn: '2026-12-14' }) })] }),
          /not after the day it was recorded/],
        ['a money date that is not a date', after({ refunds: [completed({ refund: evidence({ refundedOn: '13 Dec 2026' }) })] }),
          /refundedOn is a date/],
        ['a recording time without Z', after({ refunds: [completed({ refund: evidence({ recordedAt: '2026-12-13T06:00:00' }) })] }),
          /recordedAt is a UTC instant/],
        ['an empty reference', after({ refunds: [completed({ refund: evidence({ reference: '  ' }) })] }), /reference is one line/],
        ['a reference of 101 characters', after({ refunds: [completed({ refund: evidence({ reference: 'r'.repeat(101) }) })] }),
          /reference is one line/],
        ['a reference with a line break', after({ refunds: [completed({ refund: evidence({ reference: 'one\ntwo' }) })] }),
          /reference is one line/],
        ['a blank note', after({ refunds: [completed({ refund: evidence({ note: ' ' }) })] }), /note is null or/],
        ['a note of 501 characters', after({ refunds: [completed({ refund: evidence({ note: 'n'.repeat(501) }) })] }), /note is null or/],
        ['an empty recorder', after({ refunds: [completed({ refund: evidence({ recordedBy: '' }) })] }), /recordedBy/],
        ['evidence keys out of order',
          after({ refunds: [completed({ refund: { reference: 'Cash receipt 0142', ...omit(evidence(), 'reference') } })] }),
          /evidence keys in order/],
        ['a floor after the Refund closed the request', after({ minApproval: '0.01' }), /minApproval is null exactly/],
      ] as [string, unknown, RegExp][]) {
        expect(() => expectStaffRefunds(body as never, oneDone), what).toThrow(check);
      }
      // A completed entry closes the request; a second approval draws on what is left.
      expect(expectStaffRefunds(after() as never, oneDone)).toHaveLength(1);
      expect(() => expectStaffRefunds(after() as never, { ...oneDone, refunded: '200.00' }), 'refunded named explicitly').not.toThrow();
      expect(() => expectPayment(after(), '1040.00', { ...collected, refund: refundCheck(oneDone) })).not.toThrow();
      expect(() => expectStaffRefunds(after({ refunds: [completed({ refund: evidence({ note: 'Handed over in person' }) })] }) as never,
        { ...oneDone, refunds: [{ ...done, refund: { ...done.refund, note: 'Handed over in person' } }] }), 'a note').not.toThrow();
      expect(() => expectStaffRefunds(after({ refunds: [completed({ refund: evidence({ recordedBy: null }) })] }) as never,
        { ...oneDone, refunds: [{ ...done, refund: { amount: '200.00' } }] }), 'a deleted recorder, fields left to the shape check').not.toThrow();
      {
        const body = after({
          openRefund: '300.00', refundable: '540.00', minApproval: '0.01', refunds: [completed(), second()],
        });
        expect(() => expectStaffRefunds(body as never, {
          openRefund: '300.00', refundable: '540.00', refunds: [done, { source: 'CUSTOMER', state: 'APPROVED', approvedAmount: '300.00' }],
        })).not.toThrow();
        expect(() => expectStaffRefunds(body as never, {
          openRefund: '300.00', refundable: '540.00', minApproval: '0.01', refunds: [done, approvedEntry('840.00', '300.00', 'moderator.m')],
        }), 'the entry builders').not.toThrow();
      }
    });

    it('holds the evidence to the expectation and never prints a reference, a note or an amount', () => {
      for (const wants of [
        { ...oneDone, refunded: '1.00' },
        { ...oneDone, refunds: [{ ...done, refund: { ...done.refund, amount: '199.00' } }] },
        { ...oneDone, refunds: [{ ...done, refund: { ...done.refund, refundedOn: '2026-12-12' } }] },
        { ...oneDone, refunds: [{ ...done, refund: { ...done.refund, reference: 'Other' } }] },
        { ...oneDone, refunds: [{ ...done, refund: { ...done.refund, note: 'A note' } }] },
        { ...oneDone, refunds: [{ ...done, refund: { ...done.refund, recordedBy: 'someone.else' } }] },
        { ...oneDone, refunds: [{ ...done, refund: null }] },
        { ...oneDone, refunds: [{ ...done, refund: undefined }] },
        { ...oneDone, refunds: [{ ...done, state: 'APPROVED' as const }] },
      ]) {
        let message = '';
        try {
          expectStaffRefunds(after() as never, wants);
        } catch (error) {
          message = String(error);
        }
        expect(message, JSON.stringify(wants)).toMatch(/the expected|refund 0 expected/);
        expect(message).not.toContain('Cash receipt');
        expect(message).not.toContain('200.00');
      }
    });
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
    // The entry and payment builders the specs share.
    const done = {
      source: 'CUSTOMER' as const, state: 'COMPLETED' as const, requestedAmount: '1040.00', approvedAmount: '200.00',
      decisionReason: 'Checked', decidedBy: 'moderator.m',
      refund: { amount: '200.00', refundedOn: '2026-12-13', reference: 'Cash receipt 0142', note: null, recordedBy: 'moderator.m' },
    };
    const oneDone = { refundable: '840.00', minApproval: null, refunds: [done] };
    const after = () => payment({ refunded: '200.00', openRefund: '0.00', refundable: '840.00', minApproval: null, refunds: [
      entry({ state: 'COMPLETED', approvedAmount: '200.00', decisionReason: 'Checked', decidedBy: 'moderator.m',
        decidedAt: '2026-12-13T05:10:00Z', refund: {
          amount: '200.00', refundedOn: '2026-12-13', reference: 'Cash receipt 0142', note: null, recordedBy: 'moderator.m',
          recordedAt: '2026-12-13T06:00:00.123456Z',
        } }),
    ] });
    expect(approvedEntry('1040.00', '1040.00', 'moderator.m', 'CUSTOMER', 'Other')).toMatchObject({ customerReason: 'Other' });
    expect(approvedEntry('1040.00', '200.00', 'moderator.m')).toEqual({
      source: 'CUSTOMER', state: 'APPROVED', requestedAmount: '1040.00', approvedAmount: '200.00', decidedBy: 'moderator.m',
    });
    expect(approvedEntry('4.00', '4.00', 'moderator.m', 'COLLECTION_EXCESS', null)).toMatchObject({
      source: 'COLLECTION_EXCESS', customerReason: null,
    });
    expect(completedEntry('1040.00', '200.00', 'moderator.m', { amount: '200.00', refundedOn: '2026-12-13' })).toEqual({
      source: 'CUSTOMER', state: 'COMPLETED', requestedAmount: '1040.00', approvedAmount: '200.00', decidedBy: 'moderator.m',
      refund: { amount: '200.00', refundedOn: '2026-12-13' },
    });
    const expectation = refundedPaymentExpectation('1040.00', '1040.00', oneDone, 'moderator.m');
    expect(expectation).toMatchObject({ state: 'COLLECTED', collected: '1040.00', excess: '0.00', entries: 1, voided: 0,
      active: { amount: '1040.00', actor: 'moderator.m' } });
    expect(() => expectPayment(after(), '1040.00', expectation)).not.toThrow();
    expect(() => expectPayment(payment(), '1040.00', expectation), 'a pending request the expectation does not name').toThrow();
    expect(refundedPaymentExpectation('1040.00', '1044.00', { refunds: [] }).excess).toBe('4.00');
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
  it('the refund readers stay on one Order and return lengths, never the text', () => {
    const rows = [{
      id: refundId, state: 'APPROVED', source: 'CUSTOMER', requestedAmount: '1040.00', approvedAmount: '1030.00',
      customerReasonLength: 31, decisionReasonLength: 28, decidedBy: 'moderator.m', requestedAt: '2026-12-13T05:00:00.123456Z',
      orderVersion: 6, decidedOrderVersion: 7,
    }];
    const recorded = [{
      id: refundId, refundRequestId: idA, amount: '200.00', refundedOn: '2026-12-11', referenceLength: 17, noteLength: null,
      recordedBy: 'moderator.m', recordedAt: '2026-12-13T06:00:00.123456Z', orderVersion: 9, hasRequestId: true,
    }];
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(rows)).mockReturnValueOnce(JSON.stringify(recorded));
    expect(refundRows(tracking)).toEqual(rows);
    const sql = sqlOf(0);
    expect(sql).toContain(`${schema}.refund_requests r`);
    expect(sql).toContain(`tracking_number = '${tracking}'`);
    expect(sql).toContain('ORDER BY r.order_version, r.requested_at');
    expect(sql).toContain('char_length(r.customer_reason)');
    expect(sql).not.toMatch(/'customerReason', r\.customer_reason\b|'decisionReason', r\.decision_reason\b/);
    expect(recordedRows(tracking)).toEqual(recorded);
    const recordedSql = sqlOf(1);
    expect(recordedSql).toContain(`${schema}.refunds f`);
    expect(recordedSql).toContain(`tracking_number = '${tracking}'`);
    expect(recordedSql).toContain('ORDER BY f.order_version, f.recorded_at');
    expect(recordedSql).toContain("to_char(f.refunded_on, 'YYYY-MM-DD')");
    expect(recordedSql).toContain('char_length(f.reference)');
    expect(recordedSql).not.toMatch(/'reference', f\.reference\b|'note', f\.note\b/);
    expect(recordedSql, 'not the requests table').not.toContain('refund_requests');
  });

  it('counts the refund rows of the schema', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('7');
    expect(refundRowTotal()).toBe(7);
    expect(sqlOf()).toContain(`${schema}.refund_requests`);
    expect(sqlOf()).not.toContain('tracking_number');
    // The Refunds themselves are counted the same way.
    vi.mocked(execFileSync).mockReset().mockReturnValueOnce('3');
    expect(recordedTotal()).toBe(3);
    expect(sqlOf()).toContain(`${schema}.refunds`);
    expect(sqlOf()).not.toContain('refund_requests');
    expect(sqlOf()).not.toContain('tracking_number');
  });

  it('moves only the active collection back, both instants, and returns its new Dhaka date', () => {
    const moved = [{ amount: '1040.00', collectedAt: '2026-12-10T05:00:00.000000Z', voided: false }];
    vi.mocked(execFileSync).mockReturnValueOnce('1').mockReturnValueOnce(JSON.stringify(moved));
    expect(moveCollectionBack(tracking, 3)).toBe('2026-12-10');
    const sql = sqlOf(0);
    expect(sql).toContain(`UPDATE ${schema}.cod_collections SET collected_at = collected_at - make_interval(days => 3)`);
    expect(sql).toContain('recorded_at = recorded_at - make_interval(days => 3)');
    expect(sql).toContain('voided_at IS NULL');
    expect(sql).toContain(`tracking_number = '${tracking}'`);
    expect(sql, 'the Delivered status change stays: the history must follow the placement').not.toContain('order_status_changes');
    vi.mocked(execFileSync).mockReset();
    vi.mocked(execFileSync).mockReturnValueOnce('0');
    expect(() => moveCollectionBack(tracking, 3)).toThrow();
    vi.mocked(execFileSync).mockReset();
    for (const days of [0, -1, 1.5, 400]) expect(() => moveCollectionBack(tracking, days), String(days)).toThrow();
    expect(vi.mocked(execFileSync)).not.toHaveBeenCalled();
  });
});
