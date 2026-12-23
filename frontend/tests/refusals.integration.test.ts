import { randomBytes, randomUUID } from 'node:crypto';
import { beforeAll, expect, it } from 'vitest';
import { loadClosure } from '../src/lib/accountClosure';
import { completeAccountRecovery } from '../src/lib/accountRecovery';
import { searchProfiles } from '../src/lib/adminProfiles';
import { listUsers } from '../src/lib/adminUsers';
import { createCatalogClient } from '../src/lib/catalog';
import { createCatalogExportClient } from '../src/lib/catalogExport';
import { createCatalogImportClient } from '../src/lib/catalogImport';
import { openGuestCheckout, placeAccountOrder, sendGuestPasswordEmail } from '../src/lib/checkout';
import { loadCustomerMessages } from '../src/lib/customerMessages';
import { createDiscountClient } from '../src/lib/discounts';
import { loadStaffMostSold } from '../src/lib/mostSold';
import { loadOrderPage } from '../src/lib/orders';
import { createProductImageClient } from '../src/lib/productImages';
import { loadProfile } from '../src/lib/profile';
import { downloadReportCsv } from '../src/lib/reports';
import type { SessionClient } from '../src/lib/session';
import { fetchStaffAccess } from '../src/lib/staff';
import { loadStaffOrderPage } from '../src/lib/staffOrders';
import { saveCancellationCutoff, saveGuestPasswordEmailSetting } from '../src/lib/storeSettings';
import { loadUserProfile } from '../src/lib/user';
import { loadWorkQueues } from '../src/lib/workQueues';
import {
  anonymousSession, apiBase, expectEnvelope, freshUser, guestSession, recordingFetch, refusal, signedIn,
  syntheticAddress, type Recorder, type SyntheticUser,
} from './integrationSupport';

// One real refusal per client: the client's own call rejects with the bounded `ApiError`, and the raw answer behind it
// is the bounded envelope. The role rules of every other route are the backend's security tests.

type Session = Pick<SessionClient, 'authenticatedFetch'>;

const importFile = () => new File(['id,version,kind,name,brandName,genericName,dosageForm,manufacturer,category,saleUnit,'
  + 'description,requireValidation,active,sellingPrice,mrp\r\n'], 'synthetic.csv', { type: 'text/csv' });

const placement = {
  placementId: randomUUID(), paymentMethod: 'COD' as const, lines: [{ productId: randomUUID(), quantity: 2 }],
  expectedTotal: '27.25', address: syntheticAddress(),
};
const messagesOrderId = randomUUID();

let customer: SyntheticUser;

beforeAll(async () => {
  customer = await freshUser('refused');
});

type Anonymous = {
  client: string; call: (session: Session) => Promise<unknown>; absent?: string[];
  /** The answer challenges for a Bearer token. */
  bearer?: boolean;
  /** A download: the refusal names no file. */
  download?: boolean;
  /** The exact English text. */
  message?: string;
};

const anonymous: Anonymous[] = [
  // N-46-01, N-47-01, ticket 46, ticket 47
  { client: 'accountClosure.loadClosure', call: loadClosure },
  // story 06
  { client: 'user.loadUserProfile', call: loadUserProfile },
  // story 08
  { client: 'adminUsers.listUsers', call: (session) => listUsers(session) },
  // ticket 11
  { client: 'profile.loadProfile', call: loadProfile },
  // ticket 33
  { client: 'orders.loadOrderPage', call: (session) => loadOrderPage(session, 0) },
  // ticket 25
  { client: 'checkout.placeAccountOrder', call: (session) => placeAccountOrder(session, placement),
    absent: [placement.placementId, placement.lines[0].productId] },
  // story 14
  { client: 'catalog.listProducts', call: (session) => createCatalogClient(session).listProducts() },
  // N-51-01, ticket 51
  { client: 'reports.downloadReportCsv', call: (session) => downloadReportCsv(session, { period: 'TODAY' }),
    download: true },
  // ticket 22
  { client: 'catalogExport.download', call: (session) => createCatalogExportClient(session).download('csv', {}),
    bearer: true, download: true },
  // ticket 21
  { client: 'catalogImport.apply',
    call: (session) => createCatalogImportClient(session).apply(randomUUID(), importFile()),
    bearer: true, message: 'Authentication is required.' },
  // story 15
  { client: 'productImages.upload', call: (session) => createProductImageClient(session).upload({
    productId: randomUUID(), id: randomUUID(),
    file: new File(['synthetic invalid bytes'], 'synthetic.png', { type: 'image/png' }),
  }), bearer: true, message: 'Authentication is required.' },
];

it.each(anonymous)('without a session, $client is 401 AUTHENTICATION_REQUIRED',
  async ({ client, call, absent, bearer, download, message }) => {
    const recorder = recordingFetch();
    expect(await refusal(client, () => call(anonymousSession(recorder))))
      .toEqual({ status: 401, code: 'AUTHENTICATION_REQUIRED' });
    const answer = recorder.last();
    expectEnvelope(answer, 401, 'AUTHENTICATION_REQUIRED', absent);
    if (bearer) expect(answer.headers.get('www-authenticate')).toBe('Bearer');
    if (download) expect(answer.headers.get('content-disposition'), 'no attachment on a refusal').toBeNull();
    if (message) expect(answer.body.message).toBe(message);
  });

const refusedToCustomer: { client: string; call: (session: SessionClient) => Promise<unknown>; absent?: string[] }[] = [
  // ticket 21
  { client: 'catalogImport.preview', call: (session) => createCatalogImportClient(session).preview(importFile()) },
  // ticket 13
  { client: 'adminProfiles.searchProfiles', call: (session) => searchProfiles(session, {}) },
  // N-38-01, ticket 38
  { client: 'storeSettings.saveCancellationCutoff',
    call: (session) => saveCancellationCutoff(session, 'CONFIRMED') },
  // N-32-01, ticket 32
  { client: 'storeSettings.saveGuestPasswordEmailSetting',
    call: (session) => saveGuestPasswordEmailSetting(session, true) },
  // N-34-01, ticket 34
  { client: 'staffOrders.loadStaffOrderPage', call: (session) => loadStaffOrderPage(session, 'PLACED', 0) },
  // N-52-01, ticket 52
  { client: 'customerMessages.loadCustomerMessages',
    call: (session) => loadCustomerMessages(session, messagesOrderId), absent: [messagesOrderId] },
  // N-48-01, N-48-03, ticket 48
  { client: 'workQueues.loadWorkQueues', call: loadWorkQueues },
  // E2E-49-30, ticket 49
  { client: 'mostSold.loadStaffMostSold', call: loadStaffMostSold },
  // story 08
  { client: 'staff.fetchStaffAccess', call: fetchStaffAccess },
  // ticket 16
  { client: 'discounts.listDiscounts', call: (session) => createDiscountClient(session).listDiscounts('ACTIVE') },
];

// `%s`, not `$client`: Vitest cuts a `$` value at 40 characters, and one client name here is longer.
it.each(refusedToCustomer.map((row) => [row.client, row] as const))('a Customer is refused: %s is 403 ACCESS_DENIED',
  async (client, { call, absent }) => {
    const recorder = recordingFetch();
    const session = await signedIn(customer, recorder);
    expect(await refusal(client, () => call(session))).toEqual({ status: 403, code: 'ACCESS_DENIED' });
    expectEnvelope(recorder.last(), 403, 'ACCESS_DENIED', absent);
  });

/** Makes the client's call and answers the recorder that holds its raw answer. */
type Proof = { client: string; status: number; code: string; call: () => Promise<{
  recorder: Recorder; refused: { status: number; code: string }; absent?: string[];
}> };

const withoutProof: Proof[] = [
  // ticket 25
  { client: 'checkout.openGuestCheckout', status: 403, code: 'ACCESS_DENIED', call: async () => {
    const recorder = recordingFetch();
    const forged = randomBytes(16).toString('hex');
    const refused = await refusal('the forged CSRF token',
      () => openGuestCheckout(forged, { baseUrl: apiBase(), fetch: recorder.fetch }));
    expect((recorder.last().headers.get('set-cookie') ?? '').includes('MW_GUEST_CHECKOUT'), 'a guest binding cookie')
      .toBe(false);
    return { recorder, refused, absent: [forged] };
  } },
  // N-32-01, ticket 32
  { client: 'checkout.sendGuestPasswordEmail', status: 401, code: 'AUTHENTICATION_FAILED', call: async () => {
    const guest = await guestSession();
    const recorder = recordingFetch(guest.options.fetch);
    const trackingNumber = `MW-${randomBytes(2).toString('hex').toUpperCase()}-ZZZZ`;
    const refused = await refusal('an unknown Order', () => sendGuestPasswordEmail(guest.csrfToken,
      { commandId: randomUUID(), trackingNumber, password: 'ABCD-EFGH-JKMN' },
      { ...guest.options, fetch: recorder.fetch }));
    return { recorder, refused };
  } },
  // ticket 07
  { client: 'accountRecovery.completeAccountRecovery', status: 400, code: 'RECOVERY_CODE_INVALID', call: async () => {
    const recorder = recordingFetch();
    const refused = await refusal('an unusable recovery code', () => completeAccountRecovery(
      { username: customer.username, recoveryCode: 'ABCD-EFGH-JKMN', newPassword: 'Synthetic-new-1' },
      { baseUrl: apiBase(), fetch: recorder.fetch }));
    return { recorder, refused };
  } },
];

it.each(withoutProof)('without its proof, $client is $status $code', async ({ status, code, call }) => {
  const { recorder, refused, absent } = await call();
  expect(refused).toEqual({ status, code });
  expectEnvelope(recorder.last(), status, code, absent);
});
