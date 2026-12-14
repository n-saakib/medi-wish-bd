import { describe, expect, it } from 'vitest';
import { projectOrderDetail, projectTrackedOrder, requestRefund } from '../src/lib/orders';
import { requestTrackedRefund } from '../src/lib/guestTracking';
import { loadStaffOrderPage, projectStaffOrderDetail, reviewRefund } from '../src/lib/staffOrders';
import contract from './fixtures/refundContract.json';
import codContract from './fixtures/codCollectionContract.json';
import { apiRoutes, orderDetailBody } from './fakeApi';

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every body and URL is recorded. */
function session(routes: Parameters<typeof apiRoutes>[0]) {
  const api = apiRoutes(routes);
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}

const customer = orderDetailBody(1);
const customerWith = (payment: unknown) => ({ ...customer, payment });
/** The Delivered staff detail of Ticket 42's fixture, repriced to the 1,040.00 of the A6 and A7 examples. */
const staffWith = (payment: unknown) => ({
  ...codContract.staffDetailDelivered, payment,
  summary: { items: '1022.75', saving: '0.00', deliveryFee: '17.25', total: '1040.00', originalTotal: '1040.00' },
});
const { customerPayments: paid, staffPayments: staff } = contract;

describe('Ticket 35 contract examples (plan section 4, A2-A7)', () => {
  it.each(Object.entries(paid))('reads the customer payment %s of A6 exactly, in key order', (_, payment) => {
    const order = projectOrderDetail(customerWith(payment));
    expect(order?.payment).toEqual(payment);
    expect(Object.keys(order?.payment ?? {})).toEqual(['paid', 'refunded', 'canRequestRefund', 'refund']);
    if (payment.refund) expect(Object.keys(order?.payment.refund ?? {})).toEqual(Object.keys(payment.refund));
    const { id, ...tracked } = customerWith(payment);
    expect(id).toBe(customer.id);
    expect(projectTrackedOrder(tracked)?.payment).toEqual(payment);
  });

  it('holds both A6 shapes of an unpaid Order with a request that outlived a void', () => {
    expect(paid.voidedRequested.paid).toBeNull();
    expect(paid.voidedRejected.paid).toBeNull();
    expect(projectOrderDetail(customerWith(paid.voidedRequested))?.payment.refund?.state).toBe('REQUESTED');
    expect(projectOrderDetail(customerWith(paid.voidedRejected))?.payment.refund?.state).toBe('REJECTED');
  });

  it('reads the earlier rejection of a deferred excess request (OD22)', () => {
    expect(projectOrderDetail(customerWith(paid.excessAfterRejection))?.payment.refund)
      .toMatchObject({ state: 'REQUESTED', reason: null, earlierRejectionReason: 'Seal intact on delivery photo' });
  });

  it.each(Object.entries(staff))('reads the staff payment %s of A7 exactly, in key order', (_, payment) => {
    const order = projectStaffOrderDetail(staffWith(payment));
    expect(order?.payment).toEqual(payment);
    expect(Object.keys(order?.payment ?? {})).toEqual(['method', 'state', 'payable', 'collected', 'excess', 'collections',
      'refunded', 'openRefund', 'refundable', 'minApproval', 'ownOrder', 'refunds']);
    expect(Object.keys(order?.payment.refunds[0] ?? {})).toEqual(['id', 'source', 'state', 'requestedAmount', 'customerReason',
      'requestedAt', 'approvedAmount', 'decisionReason', 'decidedBy', 'decidedAt', 'refund']);
  });

  it('keeps the withdrawn entry before the approved one and the viewer flag', () => {
    const payment = projectStaffOrderDetail(staffWith(staff.approvedThenWithdrawn))?.payment;
    expect(payment?.refunds.map((entry) => entry.state)).toEqual(['WITHDRAWN', 'APPROVED']);
    expect(payment?.ownOrder).toBe(true);
    expect(payment?.minApproval).toBe('0.01');
  });

  it('sends exactly the submit body of A2 on the account and the guest route', async () => {
    const bodies: string[] = [];
    const answer = async (request: Request) => { bodies.push(await request.text()); return Response.json(customerWith(paid.requested)); };
    const client = session({ [`/api/user/me/orders/${customer.id}/refund-request`]: answer });
    await requestRefund(client, customer.id, contract.submitBody.reason);
    const tracked = Object.fromEntries(Object.entries(customerWith(paid.requested)).filter(([key]) => key !== 'id'));
    const guest = apiRoutes({ '/api/guest-orders/current/refund-request': async (request) => {
      bodies.push(await request.text()); return Response.json(tracked); } });
    await requestTrackedRefund('csrf-token', contract.submitBody.reason, { baseUrl: 'https://api.example.test', fetch: guest.fetch });
    expect(bodies.map((body) => JSON.parse(body))).toEqual([contract.submitBody, contract.submitBody]);
  });

  it('sends exactly the review bodies of A3 and the queue key of A5', async () => {
    const bodies: string[] = [];
    const id = codContract.staffDetailDelivered.id;
    const answer = async (request: Request) => { bodies.push(await request.text()); return Response.json(staffWith(staff.pendingExcess)); };
    const client = session({
      [`/api/staff/orders/${id}/refund/review`]: answer,
      '/api/staff/orders': () => Response.json({ items: [], page: 0, size: 20, totalItems: 0 }),
    });
    const { version, ...approve } = contract.reviewBodies.approve;
    await reviewRefund(client, id, version, { outcome: 'APPROVE', amount: approve.amount, reason: approve.reason });
    await reviewRefund(client, id, contract.reviewBodies.reject.version,
      { outcome: 'REJECT', reason: contract.reviewBodies.reject.reason });
    expect(bodies.map((body) => JSON.parse(body))).toEqual([contract.reviewBodies.approve, contract.reviewBodies.reject]);
    await loadStaffOrderPage(client, 'REFUNDS', 0);
    expect(new URL(client.api.requests.at(-1)?.url ?? '').search).toBe(contract.queueQuery);
  });
});
