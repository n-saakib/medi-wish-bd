import { expect, it } from 'vitest';
import { followUpMessages, loadCustomerMessages, markFollowedUp } from '../src/lib/customerMessages';
import { createSessionClient } from '../src/lib/session';
import { loadStaffOrderPage } from '../src/lib/staffOrders';
import { registerUser } from '../src/lib/user';
import { seedDeliveryOutcome } from './browser/notificationFailureSeeds';
import { awaitDeliveryState } from './browser/notificationStatus';
import { testSchemaVariable } from './browser/testApi';
import {
  apiBase, freshUser, placeAccountOrderFor, recordingFetch, seedProduct, signedIn, staffOrder, syntheticUser,
} from './integrationSupport';

it.skipIf(!process.env[testSchemaVariable])('N-52-01 a failed customer message is read as Failed/Refused by staff, listed, and leaves the Order Placed', async () => {
  const productId = await seedProduct('36.00');
  // With an email, so that no message without a contact lists the Order before the seeded refusal does.
  const user = syntheticUser('mfcust');
  const customer = { ...user, email: `${user.username}@example.test` };
  await registerUser(customer, { baseUrl: apiBase() });
  const moderator = await freshUser('mfmod', 'MODERATOR');
  const { orderId, trackingNumber } = await placeAccountOrderFor(customer, productId);

  const token = async () => (await createSessionClient({ baseUrl: apiBase() })
    .signIn(moderator.username, moderator.password)).accessToken;
  // The scheduled worker of the packaged jar sends the SMS; the seed stands in for a provider refusal.
  await awaitDeliveryState(token, trackingNumber, 'SMS', 'SENT', 30_000, apiBase());
  await seedDeliveryOutcome(trackingNumber, 'ORDER_PLACED', 'SMS', 'REJECTED');

  const recorder = recordingFetch();
  const staff = await signedIn(moderator, recorder);
  const messages = await loadCustomerMessages(staff, orderId);
  const answer = recorder.last();
  expect(answer.headers.get('cache-control')).toContain('no-store');
  expect(answer.text.includes(trackingNumber), 'no Tracking Number echo').toBe(false);
  const body = answer.body as { items: Record<string, unknown>[] };
  expect(Object.keys(body).sort()).toEqual(['items', 'totalItems']);
  const failed = body.items.find((item) => item.event === 'ORDER_PLACED' && item.channel === 'SMS');
  expect(failed, 'the placed SMS item is present').toBeDefined();
  expect(Object.keys(failed!).sort())
    .toEqual(['attempts', 'channel', 'event', 'followedUp', 'occurrence', 'reason', 'status', 'updatedAt']);
  expect(failed).toMatchObject({ occurrence: 1, status: 'FAILED', reason: 'REFUSED', followedUp: null });

  const pager = await signedIn(moderator);
  const listed: string[] = [];
  for (let page = 0; ; page += 1) {
    const list = await loadStaffOrderPage(pager, 'MESSAGES', page);
    listed.push(...list.items.filter((item) => item.id === orderId).map((item) => item.status));
    if (listed.length > 0 || list.items.length === 0 || (page + 1) * list.size >= list.totalItems) break;
  }
  expect(listed, 'the Order is in the Failed messages list, still Placed').toEqual(['PLACED']);
  expect((await staffOrder(moderator, orderId)).status, 'the Order status is unchanged').toBe('PLACED');

  const followed = await markFollowedUp(await signedIn(moderator), orderId, followUpMessages(messages.items));
  expect(followed.items.find((item) => item.event === 'ORDER_PLACED' && item.channel === 'SMS'))
    .toMatchObject({ occurrence: 1, status: 'FAILED', followedUp: { by: moderator.username, at: expect.any(String) } });
}, 120_000);
