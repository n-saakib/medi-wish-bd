import { describe, expect, it } from 'vitest';
import { projectDeliveryOrder, projectOutcomeAnswer, recordDelivered, recordFailedAttempt } from '../src/lib/deliveryOrders';
import { arrangeRetry, projectStaffOrderDetail, recordFailedAttempt as recordStaffFailed, recordReturn } from '../src/lib/staffOrders';
import contract from './fixtures/deliveryOutcomeContract.json';
import { apiRoutes } from './fakeApi';

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every body is recorded. */
function session(routes: Parameters<typeof apiRoutes>[0]) {
  const api = apiRoutes(routes);
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}

describe('Ticket 41 contract examples (plan section 4, C1)', () => {
  it('reads the delivery items of 4.2 with their previous attempt, or null for a first attempt', () => {
    expect(projectDeliveryOrder(contract.deliveryItemOut)).toEqual(contract.deliveryItemOut);
    expect(projectDeliveryOrder(contract.deliveryItemFirstAttempt)).toEqual(contract.deliveryItemFirstAttempt);
  });

  it('keeps the key order of Ticket 40 followed by previousAttempt and cancellationRequested', () => {
    expect(Object.keys(contract.deliveryItemOut).slice(-2)).toEqual(['previousAttempt', 'cancellationRequested']);
    expect(Object.keys(contract.deliveryItemOut).slice(0, 4)).toEqual(['id', 'trackingNumber', 'version', 'status']);
  });

  it('reads the Delivered and Failed answers at the next version and refuses them as list items', () => {
    expect(projectOutcomeAnswer(contract.deliveredAnswer, 'DELIVERED', 8)).toEqual(contract.deliveredAnswer);
    expect(projectOutcomeAnswer(contract.failedAnswer, 'FAILED_DELIVERY', 8)).toEqual(contract.failedAnswer);
    expect(projectDeliveryOrder(contract.deliveredAnswer)).toBeUndefined();
    expect(projectDeliveryOrder(contract.failedAnswer)).toBeUndefined();
  });

  it('reads the staff detail of 4.3: notes on Failed entries only, the assignee eligible while Out for delivery', () => {
    const order = projectStaffOrderDetail(contract.staffDetailRetried);
    expect(order?.history.map((entry) => entry.note))
      .toEqual([null, null, null, null, 'Nobody home, phone off.', null]);
    expect(order?.payment).toEqual({
      method: 'COD', state: 'NOT_COLLECTED', payable: '316.00', collected: '0.00', excess: '0.00', collections: [],
      refunded: '0.00', openRefund: '0.00', refundable: '0.00', minApproval: null, ownOrder: false, refunds: [],
    });
    expect(order?.deliveryPerson).toEqual({ username: 'dp.rafiq', eligible: true });
  });

  it('sends exactly the command bodies of 4.4', async () => {
    const id = contract.deliveryItemOut.id;
    const deliveryId = contract.deliveredAnswer.id;
    const bodies: Record<string, string> = {};
    const record = (name: string, answer: unknown) => async (request: Request) => {
      bodies[name] = await request.text();
      return Response.json(answer);
    };
    const client = session({
      [`/api/delivery/orders/${deliveryId}/delivered`]: record('delivered', { ...contract.deliveredAnswer, version: 10 }),
      [`/api/delivery/orders/${deliveryId}/failed`]: record('failed', { ...contract.failedAnswer, version: 10 }),
      [`/api/staff/orders/${id}/retry`]: record('retry', contract.staffDetailRetried),
      [`/api/staff/orders/${id}/returned`]: record('returned', contract.staffDetailRetried),
      [`/api/staff/orders/${id}/failed`]: record('staffFailed', contract.staffDetailRetried),
    });
    await recordDelivered(client, deliveryId, 9);
    await recordFailedAttempt(client, deliveryId, 9, contract.commandBodies.failed.note);
    await arrangeRetry(client, id, 8, contract.commandBodies.retry.deliveryPersonId);
    await recordReturn(client, id, 8);
    await recordStaffFailed(client, id, 7, contract.commandBodies.staffFailed.note);
    expect(JSON.parse(bodies.delivered)).toEqual(contract.commandBodies.delivered);
    expect(JSON.parse(bodies.failed)).toEqual(contract.commandBodies.failed);
    expect(JSON.parse(bodies.retry)).toEqual(contract.commandBodies.retry);
    expect(JSON.parse(bodies.returned)).toEqual(contract.commandBodies.returned);
    expect(JSON.parse(bodies.staffFailed)).toEqual(contract.commandBodies.staffFailed);
  });
});
