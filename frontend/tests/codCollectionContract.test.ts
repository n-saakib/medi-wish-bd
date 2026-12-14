import { describe, expect, it } from 'vitest';
import { projectStaffOrderDetail, recordCollection, voidCollection } from '../src/lib/staffOrders';
import contract from './fixtures/codCollectionContract.json';
import { apiRoutes } from './fakeApi';

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every body is recorded. */
function session(routes: Parameters<typeof apiRoutes>[0]) {
  const api = apiRoutes(routes);
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}

/** The Delivered staff detail of the fixture carrying `payment`. */
const detail = (payment: unknown) => ({ ...contract.staffDetailDelivered, payment });
const collected = contract.paymentCollectedAfterVoid;
const [voided, active] = collected.collections;

describe('Ticket 42 contract examples (plan section 4, C4)', () => {
  it('reads the not collected payment of C4', () => {
    expect(projectStaffOrderDetail(detail(contract.paymentNotCollected))?.payment).toEqual(contract.paymentNotCollected);
  });

  it('reads the voided 3160 mistake and the corrected 320 record of C4, oldest first', () => {
    const payment = projectStaffOrderDetail(detail(collected))?.payment;
    expect(payment).toEqual(collected);
    expect(payment?.collections.map((entry) => [entry.amount, entry.voidedAt === null])).toEqual([['3160.00', false], ['320.00', true]]);
  });

  it('keeps the C4 key order', () => {
    expect(Object.keys(collected)).toEqual(['method', 'state', 'payable', 'collected', 'excess', 'collections',
      'refunded', 'openRefund', 'refundable', 'minApproval', 'ownOrder', 'refunds']);
    expect(Object.keys(voided)).toEqual(['amount', 'collectedAt', 'recordedAt', 'actor', 'note', 'voidedAt', 'voidedBy', 'voidReason']);
  });

  it('reads deleted users as null actor and voidedBy', () => {
    const payment = { ...collected, collections: [{ ...voided, actor: null, voidedBy: null }, { ...active, actor: null }] };
    expect(projectStaffOrderDetail(detail(payment))?.payment).toEqual(payment);
  });

  const withoutMethod = Object.fromEntries(Object.entries(collected).filter(([key]) => key !== 'method'));
  it.each([
    ['a missing key', withoutMethod],
    ['an extra key', { ...collected, refund: '4.00' }],
    ['a method other than COD', { ...collected, method: 'ONLINE' }],
    ['an unknown state', { ...collected, state: 'PARTIAL' }],
    ['a state that disagrees with the active entry', { ...collected, state: 'NOT_COLLECTED' }],
    ['collected other than the active amount', { ...collected, collected: '316.00' }],
    ['excess other than what collected exceeds payable by', { ...collected, excess: '0.00' }],
    ['a payable other than the Order total', { ...collected, payable: '320.00', excess: '0.00' }],
    ['money as a number', { ...collected, collected: 320 }],
    ['money at another scale', { ...collected, excess: '4.0' }],
    ['two active entries', { ...collected, collections: [{ ...voided, voidedAt: null, voidedBy: null, voidReason: null }, active] }],
    ['a zero amount', { ...collected, collections: [voided, { ...active, amount: '0.00' }], collected: '0.00', excess: '0.00' }],
    ['a voided entry without a reason', { ...collected, collections: [{ ...voided, voidReason: null }, active] }],
    ['void fields on an active entry', { ...collected, collections: [voided, { ...active, voidReason: 'Stray.' }] }],
    ['an entry with an extra key', { ...collected, collections: [voided, { ...active, id: 1 }] }],
    ['collections that are not a list', { ...collected, collections: null }],
  ])('refuses a payment with %s', (_, payment) => {
    expect(projectStaffOrderDetail(detail(payment))).toBeUndefined();
  });

  it('sends exactly the record and void bodies of C2 and C3', async () => {
    const id = contract.staffDetailDelivered.id;
    const bodies: Record<string, string> = {};
    const answer = (name: string, body: unknown) => async (request: Request) => {
      bodies[name] = await request.text();
      return Response.json(body);
    };
    const client = session({
      [`/api/staff/orders/${id}/collection`]: answer('record', { ...detail(contract.paymentNotCollected), version: 13,
        payment: { ...contract.paymentNotCollected, state: 'COLLECTED', collected: '316.00', refundable: '316.00',
          collections: [{ ...active, amount: '316.00', note: null }] } }),
      [`/api/staff/orders/${id}/collection/void`]: answer('void', { ...detail(contract.paymentNotCollected), version: 14,
        payment: { ...contract.paymentNotCollected, collections: [voided] } }),
    });
    const { version: recordVersion, ...record } = contract.commandBodies.record;
    await recordCollection(client, id, recordVersion, record);
    await voidCollection(client, id, contract.commandBodies.void.version, contract.commandBodies.void.reason);
    expect(JSON.parse(bodies.record)).toEqual(contract.commandBodies.record);
    expect(JSON.parse(bodies.void)).toEqual(contract.commandBodies.void);
  });
});
