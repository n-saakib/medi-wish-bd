import { describe, expect, it } from 'vitest';
import { projectDeliveryOrder, projectOutcomeAnswer } from '../src/lib/deliveryOrders';
import { projectOrderDetail } from '../src/lib/orders';
import { addCoordinationNote, projectStaffOrderDetail, projectStaffOrderPage, recordCancellationRequest } from '../src/lib/staffOrders';
import contract from './fixtures/cancellationRequestContract.json';
import { apiRoutes } from './fakeApi';

/** A session whose `authenticatedFetch` sends through `apiRoutes`, so every body is recorded. */
function session(routes: Parameters<typeof apiRoutes>[0]) {
  const api = apiRoutes(routes);
  return { api, authenticatedFetch: async <T>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) =>
    read(await api.fetch(new URL(path, 'https://api.example.test'), init)) };
}

describe('Ticket 43 contract examples (plan section 4, C1)', () => {
  it('reads the staff detail with an open request and its coordination note, and the closed outcomes', () => {
    const open = projectStaffOrderDetail(contract.staffDetailOpen);
    expect(open?.cancellationRequest).toEqual(contract.staffDetailOpen.cancellationRequest);
    expect(open?.cancellationRequest?.outcome).toBeNull();
    expect(open?.cancellationRequest?.notes).toHaveLength(1);
    expect(projectStaffOrderDetail(contract.staffDetailDelivered)?.cancellationRequest?.outcome).toBe('DELIVERED');
    expect(projectStaffOrderDetail(contract.staffDetailReturned)?.cancellationRequest?.outcome).toBe('RETURNED');
  });

  it('reads the queue items with their flag: true only while Out for delivery', () => {
    const page = (items: unknown[]) => ({ items, page: 0, size: 20, totalItems: items.length });
    const read = projectStaffOrderPage(page([contract.queueItemOpen, contract.queueItemClosed]));
    expect(read?.items.map((item) => [item.status, item.cancellationRequested])).toEqual([['OUT_FOR_DELIVERY', true], ['DELIVERED', false]]);
  });

  it('reads the delivery items and the outcome answers on a requested Order, whose flag is false', () => {
    expect(projectDeliveryOrder(contract.deliveryItemRequested)?.cancellationRequested).toBe(true);
    expect(projectDeliveryOrder(contract.deliveryItemPlain)?.cancellationRequested).toBe(false);
    expect(projectOutcomeAnswer(contract.deliveredAnswer, 'DELIVERED', 11)).toEqual(contract.deliveredAnswer);
    expect(projectOutcomeAnswer(contract.failedAnswer, 'FAILED_DELIVERY', 11)).toEqual(contract.failedAnswer);
  });

  it('reads the customer detail with the REQUESTED option', () => {
    expect(projectOrderDetail(contract.customerDetailRequested)?.cancellation).toBe('REQUESTED');
  });

  it('sends exactly the command bodies of the contract', async () => {
    const { request, note, returned } = contract.commandBodies;
    const path = `/api/staff/orders/${contract.staffDetailOpen.id}`;
    const client = session({
      [`${path}/cancellation-request`]: () => Response.json(contract.staffDetailOpen),
      [`${path}/cancellation-request/notes`]: () => Response.json(contract.staffDetailOpen),
    });
    await recordCancellationRequest(client, contract.staffDetailOpen.id, request.version, request.reason as 'CUSTOMER_REQUEST', request.note);
    await addCoordinationNote(client, contract.staffDetailOpen.id, note.version, note.note);
    const bodies = await Promise.all(client.api.requests.map(async (sent) => JSON.parse(await sent.text()) as unknown));
    expect(bodies).toEqual([request, note]);
    expect(returned).toEqual({ version: 11 });
  });
});
