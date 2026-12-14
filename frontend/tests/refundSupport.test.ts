import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSession } from './browser/apiSession';
import { expectPayment } from './browser/codCollectionSupport';
import {
  type ApprovedRefund, afterRecord, approvalFloorUnits, approvedCustomer, approvedEntry, approvedPayment, expectedRecord,
  recordOrderTotal, recordedPayment, refundDateLabel, refundedCustomer, collectedPaymentExpectation, collectionDhakaDate, completedEntry,
  customerPaymentKeyOrder, customerRefundKeyOrder, dhakaDateOf, dhakaDay, dhakaMidnightCrossed, expectCustomerPayment, expectStaffRefunds, findRefund,
  findRefundToSend, forbiddenCustomerRefundKeys, guestRefundApi, isRefundRecordRequest, isRefundReviewRequest,
  isRefundSubmitRequest, logSecretAmount, markupRefundReference, moveCollectionBack, outboxRefundEvents, recordedEvidence,
  recordedRows, recordedTotal, refundApi, refundCheck, refundCopy, refundedPaymentExpectation, refundEventCounts,
  refundRecordBody, refundRecordKeyOrder, refundRoutes, refundRows, refundRowTotal, reviewBody, staffRefundEntryKeyOrder,
  submitBody, syntheticDecisionReason, syntheticRefundNote, syntheticRefundReason, syntheticRefundReference,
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
    // Ticket 36: the record route and the Refunds to send query.
    expect(refundRoutes.record(idA)).toBe(`/api/staff/orders/${idA}/refund/record`);
    expect(refundRoutes.tabToSendQuery()).toBe('?refund=APPROVED&page=0');
    expect(refundRoutes.tabToSendQuery(3)).toBe('?refund=APPROVED&page=3');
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
    expect(refundCopy.wentThrough).toBe('Your decision went through.');
    expect(refundCopy.stale).toBe(staffOrdersCopy.stale);
    expect(refundCopy.customerStale).toBe('This record changed after you opened it. Reload and try again.');
  });

  it('keeps the Ticket 36 copy: the reworded 35 lines and the record dialog, notices and evidence', () => {
    expect(refundCopy.approveNote).toBe('An approval is final and blocks voiding this cash.');
    expect(refundCopy.ownOrderLine).toBe('Another staff member must handle refunds on your own order.');
    expect(refundCopy.voidUnavailableRefunded).toBe('Void isn\'t available because a refund was recorded against this cash.');
    expect(refundCopy.tabToSend).toBe('Refunds to send');
    expect(refundCopy.tabToSendCaption).toBe('Orders with an approved refund not yet recorded, oldest approval first');
    expect(refundCopy.recordButton).toBe('Record refund sent');
    expect(refundCopy.recordTitle).toBe('Record refund sent');
    expect(refundCopy.recordSummary('200.00', 'mod.rahim', '13 Dec 2026, 10:00 am')).toBe('Approved ৳200.00 by mod.rahim · 13 Dec 2026, 10:00 am');
    expect(refundCopy.recordDateLabel).toBe('Date the money was handed back');
    expect(refundCopy.recordReferenceHint).toBe('Receipt or voucher number, or who handed the cash back. Staff only.');
    expect(refundCopy.recordAtLeast('4.00')).toBe('At least ৳4.00, the excess cash');
    expect(refundCopy.recordFull('4.00')).toBe('Record the full ৳4.00');
    expect(refundCopy.recordRestCloses('50.00')).toBe('The remaining ৳50.00 of this approval will close. The customer can ask again.');
    expect(refundCopy.recordFinal).toBe('A refund record is final. Check the amount, date and reference before saving.');
    expect(refundCopy.recordPrimary('1040.00')).toBe('Record ৳1,040.00 sent');
    expect(refundCopy.chipRefundedStaff).toBe('Refunded');
    expect(refundCopy.evidence('200.00', '13 Dec 2026', 'mod.rahim', 'Cash receipt 0142'))
      .toBe('Refunded ৳200.00 on 13 Dec 2026 by mod.rahim · Ref: Cash receipt 0142');
    expect(refundCopy.chipRefunded('200.00')).toBe('Refunded · ৳200.00');
    expect(refundCopy.sentOn('13 Dec 2026')).toBe('Sent on 13 Dec 2026');
    expect(refundCopy.refundRecorded).toBe('Refund recorded.');
    expect(refundCopy.refundRecordWentThrough).toBe('Your refund record went through.');
    expect(refundCopy.refundRecordWentThrough, 'distinct from the review notice').not.toBe(refundCopy.wentThrough);
  });

  it('pins the key orders of the customer payment, its refund, a staff entry and its evidence', () => {
    expect(customerPaymentKeyOrder).toEqual(['paid', 'refunded', 'canRequestRefund', 'refund']);
    expect(customerRefundKeyOrder).toEqual([
      'state', 'amount', 'reason', 'decisionReason', 'requestedAt', 'earlierRejectionReason', 'refundedOn',
    ]);
    expect(staffRefundEntryKeyOrder).toEqual([
      'id', 'source', 'state', 'requestedAmount', 'customerReason', 'requestedAt', 'approvedAmount', 'decisionReason',
      'decidedBy', 'decidedAt', 'refund',
    ]);
    expect(refundRecordKeyOrder).toEqual(['amount', 'refundedOn', 'reference', 'note', 'recordedBy', 'recordedAt']);
    for (const key of ['reference', 'note', 'recordedBy', 'recordedAt']) {
      expect(forbiddenCustomerRefundKeys, key).toContain(key);
    }
  });

  it('adds the Refunds tab as a queue filter with its own copy', () => {
    expect(staffOrdersCopy.tabs.REFUNDS).toBe('Refunds');
    expect(staffOrdersCopy.caption.REFUNDS).toBeTruthy();
    expect(staffOrdersCopy.empty.REFUNDS).toBeTruthy();
    expect(staffOrdersCopy.tabs.REFUNDS_TO_SEND).toBe('Refunds to send');
    expect(staffOrdersCopy.caption.REFUNDS_TO_SEND).toBeTruthy();
    expect(staffOrdersCopy.empty.REFUNDS_TO_SEND).toBeTruthy();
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

  it('builds a record body of exactly five keys in the order of A2, the note null unless given', () => {
    expect(refundRecordBody({ version: 7, amount: '200.00', refundedOn: '2026-12-13', reference: 'Cash receipt 0142' }))
      .toEqual({ version: 7, amount: '200.00', refundedOn: '2026-12-13', reference: 'Cash receipt 0142', note: null });
    expect(Object.keys(refundRecordBody({ version: 7, amount: '200.00', refundedOn: '2026-12-13', reference: 'r', note: 'n' })))
      .toEqual(['version', 'amount', 'refundedOn', 'reference', 'note']);
    expect(refundRecordBody({ version: 7, amount: '1.00', refundedOn: '2026-12-13', reference: 'r', note: 'Short' }).note).toBe('Short');
  });

  it('draws synthetic evidence that differs per call, in the plan\'s shapes', () => {
    expect(syntheticRefundReference()).toMatch(/^Synthetic cash ref [0-9a-f]{6}$/);
    expect(syntheticRefundReference()).not.toBe(syntheticRefundReference());
    expect(markupRefundReference()).toMatch(/^<b>ref<\/b> & "q" [0-9a-f]{6}$/);
    expect(markupRefundReference()).not.toBe(markupRefundReference());
    expect(syntheticRefundNote()).toMatch(/^Synthetic: /);
    expect(syntheticRefundNote()).not.toBe(syntheticRefundNote());
  });

  it('reads an Asia/Dhaka date from the fixed +06:00 offset, whatever the machine zone', () => {
    expect(dhakaDateOf('2026-12-13T17:59:59Z')).toBe('2026-12-13');
    expect(dhakaDateOf('2026-12-13T18:00:00Z')).toBe('2026-12-14');
    expect(dhakaDateOf('2026-12-13T00:00:00Z')).toBe('2026-12-13');
    expect(dhakaDateOf(Date.parse('2026-12-31T20:00:00Z'))).toBe('2027-01-01');
    expect(dhakaDateOf(new Date('2026-12-13T05:00:00.123456Z'))).toBe('2026-12-13');
    expect(() => dhakaDateOf('not a time')).toThrow();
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

  it('tells a record from a review, a submit and the collection record (Ticket 36)', () => {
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
    await api.record(idA, refundRecordBody({ version: 5, amount: '10.00', refundedOn: '2026-12-13', reference: 'Ref 1' }));
    await api.toSend(1);
    expect(call.mock.calls).toEqual([
      ['POST', `/api/user/me/orders/${idA}/refund-request`, { data: '{"reason":"Damaged"}', headers: json }],
      ['POST', `/api/staff/orders/${idA}/refund/review`,
        { data: '{"version":3,"outcome":"APPROVE","amount":"10.00","reason":"Checked"}', headers: json }],
      ['GET', '/api/staff/orders?refund=PENDING&page=0'],
      ['GET', '/api/staff/orders?refund=PENDING&page=2'],
      ['POST', `/api/user/me/orders/${idA}/refund-request`, { data: 'reason=x', headers: { 'Content-Type': 'text/plain' }, token: null }],
      ['POST', `/api/staff/orders/${idA}/refund/record`,
        { data: '{"version":5,"amount":"10.00","refundedOn":"2026-12-13","reference":"Ref 1","note":null}', headers: json }],
      ['GET', '/api/staff/orders?refund=APPROVED&page=1'],
    ]);
  });

  it('exposes the guest submit and the Refunds tab lookup', () => {
    expect(typeof guestRefundApi({} as never).submit).toBe('function');
    expect(typeof findRefund).toBe('function');
    expect(typeof findRefundToSend).toBe('function');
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

  it('accepts an unpaid Order, a paid Order with the button and each refund state', () => {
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

  it('accepts a recorded Refund: REFUNDED with the money date, the sum and the button back (Ticket 36)', () => {
    const wants = { paid: '1040.00', refunded: '200.00', canRequestRefund: true,
      refund: { state: 'REFUNDED' as const, amount: '200.00', refundedOn: '2026-12-13', reason: 'Damaged' } };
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
  });

  it('refuses a recorded Refund that breaks A4, and one the expectation does not name', () => {
    const wants = { paid: '1040.00', refunded: '200.00', canRequestRefund: true,
      refund: { state: 'REFUNDED' as const, amount: '200.00', refundedOn: '2026-12-13', reason: 'Damaged' } };
    for (const [what, body] of [
      ['REFUNDED without a money date', refunded('200.00', { refund: refund({ state: 'REFUNDED', amount: '200.00' }) })],
      ['a money date beside REQUESTED', payment({ refunded: '200.00', refund: refund({ refundedOn: '2026-12-13' }) })],
      ['a money date that is not a date', refunded('200.00', { refund: refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '13 Dec' }) })],
      ['REFUNDED without an amount', refunded('200.00', { refund: refund({ state: 'REFUNDED', refundedOn: '2026-12-13' }) })],
      ['a Refund above refunded', refunded('200.00', { refund: refund({ state: 'REFUNDED', amount: '200.01', refundedOn: '2026-12-13' }) })],
      ['REFUNDED with nothing refunded', refunded('200.00', { refunded: '0.00' })],
      ['refunded above paid', refunded('1040.01', { refund: refund({ state: 'REFUNDED', amount: '1040.01', refundedOn: '2026-12-13' }) })],
      ['refunded without paid', payment({ paid: null, refunded: '1.00' })],
      ['an approval above what is left', payment({ refunded: '200.00', refund: refund({ state: 'APPROVED', amount: '840.01' }) })],
      ['a button with nothing left to return', refunded('1040.00', { refund: refund({ state: 'REFUNDED', amount: '1040.00', refundedOn: '2026-12-13' }) })],
      ['a refunded without cents', refunded('200')],
      ['a missing refunded', omit(refunded('200.00'), 'refunded')],
      ['the reference under the refund', refunded('200.00', { refund: { ...refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13' }), reference: 'Ref' } })],
      ['the note under the refund', refunded('200.00', { refund: { ...refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13' }), note: 'n' } })],
      ['the recorder under the refund', refunded('200.00', { refund: { ...refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13' }), recordedBy: 'm' } })],
      ['the recording time under the refund', refunded('200.00', { refund: { ...refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13' }), recordedAt: '2026-12-13T05:00:00Z' } })],
      ['refundedOn before the amount keys', refunded('200.00', { refund: { refundedOn: '2026-12-13', ...omit(refund({ state: 'REFUNDED', amount: '200.00', refundedOn: '2026-12-13' }), 'refundedOn') } })],
    ] as [string, unknown][]) {
      expect(() => expectCustomerPayment(body, wants), what).toThrow();
    }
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
    for (const [what, body] of [
      ['an id under the payment', { id: refundId, ...payment() }],
      ['a missing refunded key', omit(payment(), 'refunded')],
      ['refunded after canRequestRefund', { paid: '1040.00', canRequestRefund: false, refunded: '0.00', refund: refund() }],
      ['a missing refundedOn', payment({ refund: omit(refund(), 'refundedOn') })],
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
      ['a button beside an approved request', payment({ canRequestRefund: true, refund: refund({ state: 'APPROVED', amount: '10.00' }) })],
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

  it('accepts the shapes of the plan and holds the figures to 5.2', () => {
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
  });

  it('refuses an inconsistent payment, each rule of A7', () => {
    for (const [what, body] of [
      ['an openRefund the request does not explain', payment({ openRefund: '1.00', refundable: '1039.00' })],
      ['a refundable that is not max(0, C - R - O)', payment({ refundable: '10.00' })],
      ['a minApproval without an open request', payment({ openRefund: '0.00', refundable: '1040.00', refunds: [] })],
      ['an approval without a minApproval (Ticket 36)', payment({ openRefund: '1030.00', refundable: '10.00', minApproval: null, refunds: [approved()] })],
      ['an approval with a floor above the A5 value', payment({ openRefund: '1030.00', refundable: '10.00', minApproval: '4.00', refunds: [approved()] })],
      ['no minApproval with a pending request', payment({ minApproval: null })],
      ['a minApproval of 0.00', payment({ minApproval: '0.00' })],
      ['a minApproval above the cap', payment({ minApproval: '1040.01' })],
      ['a floor that is not the excess', payment({ minApproval: '4.00' })],
      ['a non-boolean ownOrder', payment({ ownOrder: 'no' })],
      ['a missing ownOrder', payment({ ownOrder: undefined })],
      ['two open requests', payment({ refunds: [entry(), entry({ id: idA, requestedAt: '2026-12-13T05:01:00Z' })] })],
      ['a decided entry without a decider time', payment({ refunds: [approved({ decidedAt: null })] })],
      ['a pending entry with a decision reason', payment({ refunds: [entry({ decisionReason: 'x' })] })],
      ['a pending entry with evidence', payment({ refunds: [entry({ refund: evidence() })] })],
      ['an approved entry with evidence', payment({ openRefund: '1030.00', refundable: '10.00', minApproval: '0.01', refunds: [approved({ refund: evidence() })] })],
      ['an entry without the trailing refund key', payment({ refunds: [omit(entry(), 'refund')] })],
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

    it('accepts a completed entry: refunded is the sum, the entry is closed, the floor is gone', () => {
      expect(expectStaffRefunds(after() as never, oneDone)).toHaveLength(1);
      expect(() => expectStaffRefunds(after() as never, { ...oneDone, refunded: '200.00' }), 'refunded named explicitly').not.toThrow();
      expect(() => expectPayment(after(), '1040.00', { ...collected, refund: refundCheck(oneDone) })).not.toThrow();
      expect(() => expectStaffRefunds(after({ refunds: [completed({ refund: evidence({ note: 'Handed over in person' }) })] }) as never,
        { ...oneDone, refunds: [{ ...done, refund: { ...done.refund, note: 'Handed over in person' } }] }), 'a note').not.toThrow();
      expect(() => expectStaffRefunds(after({ refunds: [completed({ refund: evidence({ recordedBy: null }) })] }) as never,
        { ...oneDone, refunds: [{ ...done, refund: { amount: '200.00' } }] }), 'a deleted recorder, fields left to the shape check').not.toThrow();
    });

    it('accepts a second cycle: the first Refund counted in R, the open approval within what is left, the floor 0.01', () => {
      const body = after({
        openRefund: '300.00', refundable: '540.00', minApproval: '0.01', refunds: [completed(), second()],
      });
      expect(() => expectStaffRefunds(body as never, {
        openRefund: '300.00', refundable: '540.00', refunds: [done, { source: 'CUSTOMER', state: 'APPROVED', approvedAmount: '300.00' }],
      })).not.toThrow();
      expect(() => expectStaffRefunds(body as never, {
        openRefund: '300.00', refundable: '540.00', minApproval: '0.01', refunds: [done, approvedEntry('840.00', '300.00', 'moderator.m')],
      }), 'the entry builders').not.toThrow();
    });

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
      for (const [what, body] of [
        ['refunded that is not the sum', after({ refunded: '199.99', refundable: '840.01' })],
        ['no refunded with a recorded Refund', after({ refunded: '0.00', refundable: '1040.00' })],
        ['refunded above collected', after({ refunded: '1040.01', refundable: '0.00', refunds: [completed({
          approvedAmount: '1040.01', refund: evidence({ amount: '1040.01' }) })] })],
        ['a Refund above its approval', after({ refunds: [completed({ refund: evidence({ amount: '200.01' }) })], refunded: '200.01', refundable: '839.99' })],
        ['a zero Refund', after({ refunds: [completed({ refund: evidence({ amount: '0.00' }) })], refunded: '0.00', refundable: '1040.00' })],
        ['a COMPLETED entry without evidence', after({ refunds: [completed({ refund: null })] })],
        ['a COMPLETED entry without an approved amount', after({ refunds: [completed({ approvedAmount: null })] })],
        ['a COMPLETED entry without a decision reason', after({ refunds: [completed({ decisionReason: null })] })],
        ['a COMPLETED entry without a decider time', after({ refunds: [completed({ decidedAt: null })] })],
        ['a money date after the day it was recorded', after({ refunds: [completed({ refund: evidence({ refundedOn: '2026-12-14' }) })] })],
        ['a money date that is not a date', after({ refunds: [completed({ refund: evidence({ refundedOn: '13 Dec 2026' }) })] })],
        ['a recording time without Z', after({ refunds: [completed({ refund: evidence({ recordedAt: '2026-12-13T06:00:00' }) })] })],
        ['an empty reference', after({ refunds: [completed({ refund: evidence({ reference: '  ' }) })] })],
        ['a reference of 101 characters', after({ refunds: [completed({ refund: evidence({ reference: 'r'.repeat(101) }) })] })],
        ['a reference with a line break', after({ refunds: [completed({ refund: evidence({ reference: 'one\ntwo' }) })] })],
        ['a blank note', after({ refunds: [completed({ refund: evidence({ note: ' ' }) })] })],
        ['a note of 501 characters', after({ refunds: [completed({ refund: evidence({ note: 'n'.repeat(501) }) })] })],
        ['an empty recorder', after({ refunds: [completed({ refund: evidence({ recordedBy: '' }) })] })],
        ['evidence keys out of order', after({ refunds: [completed({ refund: { reference: 'Cash receipt 0142', ...omit(evidence(), 'reference') } })] })],
        ['a missing evidence key', after({ refunds: [completed({ refund: omit(evidence(), 'note') })] })],
        ['an extra evidence key', after({ refunds: [completed({ refund: { ...evidence(), id: refundId } })] })],
        ['a floor after the Refund closed the request', after({ minApproval: '0.01' })],
        ['an open refund after the Refund closed the request', after({ openRefund: '200.00', refundable: '640.00' })],
        ['a refundable that ignores R', after({ refundable: '1040.00' })],
        ['a withdrawn completed excess entry', after({ refunds: [completed({ state: 'WITHDRAWN' })] })],
      ] as [string, unknown][]) {
        expect(() => expectStaffRefunds(body as never, oneDone), what).toThrow();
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

    it('builds the entries and the payment expectation the specs share', () => {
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

  it('reads the Refunds of one Order, oldest first, with lengths and never the evidence text (Ticket 36)', () => {
    const rows = [{
      id: refundId, refundRequestId: idA, amount: '200.00', refundedOn: '2026-12-11', referenceLength: 17, noteLength: null,
      recordedBy: 'moderator.m', recordedAt: '2026-12-13T06:00:00.123456Z', orderVersion: 9, hasRequestId: true,
    }];
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(rows));
    expect(recordedRows(tracking)).toEqual(rows);
    const sql = sqlOf();
    expect(sql).toContain(`${schema}.refunds f`);
    expect(sql).toContain(`tracking_number = '${tracking}'`);
    expect(sql).toContain('ORDER BY f.order_version, f.recorded_at');
    expect(sql).toContain("to_char(f.refunded_on, 'YYYY-MM-DD')");
    expect(sql).toContain('char_length(f.reference)');
    expect(sql).not.toMatch(/'reference', f\.reference\b|'note', f\.note\b/);
    expect(sql, 'not the requests table').not.toContain('refund_requests');
  });

  it('reads the stored evidence text only through its own reader, for a boolean comparison', () => {
    const rows = [{ reference: 'Synthetic cash ref 0a1b2c', note: null }];
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify(rows));
    expect(recordedEvidence(tracking)).toEqual(rows);
    expect(sqlOf()).toContain("'reference', f.reference, 'note', f.note");
    expect(sqlOf()).toContain(`tracking_number = '${tracking}'`);
  });

  it('counts the Refunds of the schema', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('3');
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
  });

  it('refuses a move that does not touch exactly one collection, and a silly number of days', () => {
    vi.mocked(execFileSync).mockReturnValueOnce('0');
    expect(() => moveCollectionBack(tracking, 3)).toThrow();
    vi.mocked(execFileSync).mockReset();
    for (const days of [0, -1, 1.5, 400]) expect(() => moveCollectionBack(tracking, days), String(days)).toThrow();
    expect(vi.mocked(execFileSync)).not.toHaveBeenCalled();
  });

  it('reads the Dhaka date of the one active collection', () => {
    const active = (collectedAt: string, voided = false) => ({ amount: '1040.00', collectedAt, voided });
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify([
      active('2026-12-01T20:00:00.000000Z', true), active('2026-12-12T17:59:00.000000Z'),
    ]));
    expect(collectionDhakaDate(tracking)).toBe('2026-12-12');
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify([active('2026-12-12T18:00:00.000000Z')]));
    expect(collectionDhakaDate(tracking)).toBe('2026-12-13');
    vi.mocked(execFileSync).mockReturnValueOnce(JSON.stringify([active('2026-12-12T18:00:00.000000Z', true)]));
    expect(() => collectionDhakaDate(tracking), 'no active collection').toThrow();
  });

  it('refuses a value that is not a Tracking Number before it reaches SQL', () => {
    expect(() => refundRows("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow();
    expect(() => outboxRefundEvents('not a tracking number')).toThrow();
    expect(() => recordedRows("MW-7K3Q-92XD'; DROP TABLE orders; --")).toThrow();
    expect(() => recordedEvidence('not a tracking number')).toThrow();
    expect(() => moveCollectionBack('not a tracking number', 3)).toThrow();
    expect(vi.mocked(execFileSync)).not.toHaveBeenCalled();
  });
});

describe('dhakaDay', () => {
  it('reads the Dhaka day, not the UTC or local one', () => {
    expect(dhakaDay(new Date('2026-12-14T18:30:00Z')).today).toBe('2026-12-15');
    expect(dhakaDay(new Date('2026-12-14T17:30:00Z')).today).toBe('2026-12-14');
  });

  it('refuses a start within five minutes of Dhaka midnight', () => {
    expect(() => dhakaDay(new Date('2026-12-14T17:56:00Z'))).toThrow(/17:55–18:05 UTC/);
    expect(() => dhakaDay(new Date('2026-12-14T18:04:59Z'))).toThrow(/17:55–18:05 UTC/);
    expect(() => dhakaDay(new Date('2026-12-14T17:54:59Z'))).not.toThrow();
  });

  it('reports a crossing during the test, and nothing on the same day', () => {
    const day = dhakaDay(new Date('2026-12-14T17:50:00Z'));
    expect(() => day.assertSameDay(new Date('2026-12-14T17:59:59Z'))).not.toThrow();
    expect(() => day.assertSameDay(new Date('2026-12-14T18:00:00Z'))).toThrow(dhakaMidnightCrossed);
    expect(dhakaMidnightCrossed).toBe('crossed Asia/Dhaka midnight; rerun');
  });
});

describe('the record expectations', () => {
  const approval = (earlier = false): ApprovedRefund => {
    const entries = earlier ? [completedEntry('1040.00', '200.00', 'moderator.m', { amount: '200.00', refundedOn: '2026-12-10' })] : [];
    const open = approvedEntry(earlier ? '840.00' : '1040.00', '300.00', 'moderator.m', 'CUSTOMER', 'Synthetic: damaged');
    return {
      reason: 'Synthetic: damaged', requestedAt: '2026-12-13T05:00:00.000000Z', decisionReason: 'Synthetic: approved',
      amount: '300.00', decidedAt: '2026-12-13T06:00:00.000000Z', collected: '1040.00', refunded: earlier ? '200.00' : '0.00',
      entries: [...entries, open],
    };
  };

  it('prints a calendar date as the pages do, without shifting it through a timezone', () => {
    expect(refundDateLabel('2026-12-13')).toBe('13 Dec 2026');
    expect(refundDateLabel('2026-01-01')).toBe('1 Jan 2026');
    expect(() => refundDateLabel('2026-12-13T00:00:00Z')).toThrow();
    expect(() => refundDateLabel('13 Dec 2026')).toThrow();
  });

  it('pins the I1 order total', () => {
    expect(recordOrderTotal).toBe('1040.00');
  });

  it('turns the last entry into a completed one with the evidence and the new totals', () => {
    const result = expectedRecord(approval(), 'moderator.m', { amount: '250.00', refundedOn: '2026-12-13', reference: 'Cash 1', note: 'Synthetic: short' });
    expect(result.refunded).toBe('250.00');
    expect(result.refundable).toBe('790.00');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({
      state: 'COMPLETED', approvedAmount: '300.00',
      refund: { amount: '250.00', refundedOn: '2026-12-13', reference: 'Cash 1', note: 'Synthetic: short', recordedBy: 'moderator.m' },
    });
  });

  it('adds the earlier Refunds to R and keeps the earlier entries; a missing note is null', () => {
    const result = expectedRecord(approval(true), 'moderator.m', { amount: '300.00', refundedOn: '2026-12-13', reference: 'Cash 2' });
    expect(result.refunded).toBe('500.00');
    expect(result.refundable).toBe('540.00');
    expect(result.entries).toHaveLength(2);
    expect(result.entries[1].refund).toMatchObject({ note: null });
  });

  it('builds the staff payment expectations before and after the record', () => {
    const before = approvedPayment(approval(true));
    expect(before).toMatchObject({ state: 'COLLECTED', collected: '1040.00' });
    const done = expectedRecord(approval(true), 'moderator.m', { amount: '300.00', refundedOn: '2026-12-13', reference: 'Cash 2' });
    const after = recordedPayment('1040.00', done);
    expect(after).toMatchObject({ state: 'COLLECTED', collected: '1040.00' });
    expect(after).not.toEqual(before);
  });

  it('builds the customer expectations: approved is not refunded; refunded asks again only while money is left', () => {
    expect(approvedCustomer('1040.00', approval(true))).toEqual({
      paid: '1040.00', refunded: '200.00', canRequestRefund: false,
      refund: { state: 'APPROVED', amount: '300.00', reason: 'Synthetic: damaged', requestedAt: '2026-12-13T05:00:00.000000Z' },
    });
    const part = expectedRecord(approval(), 'moderator.m', { amount: '300.00', refundedOn: '2026-12-13', reference: 'Cash 1' });
    expect(refundedCustomer('1040.00', part, 'Synthetic: damaged')).toEqual({
      paid: '1040.00', refunded: '300.00', canRequestRefund: true,
      refund: { state: 'REFUNDED', amount: '300.00', reason: 'Synthetic: damaged', refundedOn: '2026-12-13' },
    });
    const whole = expectedRecord({ ...approval(), amount: '1040.00' }, 'moderator.m', { amount: '1040.00', refundedOn: '2026-12-13', reference: 'Cash 1' });
    expect(refundedCustomer('1040.00', whole, null).canRequestRefund, 'nothing left to refund').toBe(false);
  });
});
