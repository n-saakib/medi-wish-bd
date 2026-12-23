import { randomBytes, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  guestPasswordPattern, loadGuestCheckoutOptions, sendGuestPasswordEmail, trackingNumberPattern,
} from '../src/lib/checkout';
import { cancelTrackedOrder, endTrackedOrder, loadTrackedOrder, lookupGuestOrder } from '../src/lib/guestTracking';
import { searchGuestOrders } from '../src/lib/staffGuestOrders';
import { regenerateGuestPassword, type RegenerationOutcome } from '../src/lib/staffOrders';
import { loadGuestPasswordEmailSetting, saveGuestPasswordEmailSetting } from '../src/lib/storeSettings';
import { testSchemaVariable } from './browser/testApi';
import {
  apiBase, expectEnvelope, freshUser, guestOrderId, guestSession, placeGuestOrderFor, recordingFetch, refusal, seedProduct,
  signedIn, staffOrder, syntheticAddress,
} from './integrationSupport';

// The guest Order clients against the packaged API: tracking, the password email, the staff search and the password
// regeneration. Products and staff need the harness, so every case is skipped without it.

const inHarness = Boolean(process.env[testSchemaVariable]);

it.skipIf(!inHarness)('ticket 30: a guest Order opens, reads and ends through the real tracking client',
  { timeout: 15_000 }, async () => {
    const productId = await seedProduct('31.00');
    const guest = await guestSession();
    const { csrfToken, options } = guest;
    const { trackingNumber, guestPassword: password, total } = await placeGuestOrderFor(guest, productId, '31.00');
    expect(trackingNumberPattern.test(trackingNumber), 'a Tracking Number').toBe(true);
    const wrong = password.split('').reverse().join('');
    expect(wrong === password, 'the wrong password differs').toBe(false);

    expect(await lookupGuestOrder(csrfToken, { trackingNumber, password: wrong }, options), 'a wrong password')
      .toBe('mismatch');
    expect(guest.has('MW_GUEST_ORDER'), 'a mismatch sets no access cookie').toBe(false);
    expect(await lookupGuestOrder(csrfToken, { trackingNumber, password }, options), 'the right pair').toBe('opened');
    expect(guest.has('MW_GUEST_ORDER'), 'the lookup set the access cookie').toBe(true);

    const found = await loadTrackedOrder(options);
    if (found.kind !== 'found') throw new Error(`Expected the tracked Order, got ${found.kind}`);
    expect(found.order.trackingNumber === trackingNumber, 'the tracked Order is the placed one').toBe(true);
    expect(found.order).toMatchObject({ status: 'PLACED', paymentMethod: 'COD', summary: { total } });
    expect('id' in found.order, 'the tracked Order carries no id').toBe(false);

    // Soft, so that a failed cancel still runs the end of the access.
    await expect.soft(cancelTrackedOrder(csrfToken, options))
      .resolves.toMatchObject({ kind: 'found', order: { status: 'CANCELLED' } });

    await endTrackedOrder(csrfToken, options);
    expect(guest.has('MW_GUEST_ORDER'), 'ending access cleared the cookie').toBe(false);
    expect(await loadTrackedOrder(options), 'no access after the end').toEqual({ kind: 'noAccess' });
  });

it.skipIf(!inHarness)(
  'N-32-01 with the option on, a guest Order placed with an email sends its password once and maps to the sent result',
  async () => {
    const admin = await freshUser('gpeadmin', 'ADMIN');
    const prior = (await loadGuestPasswordEmailSetting(await signedIn(admin))).enabled;
    try {
      expect(await saveGuestPasswordEmailSetting(await signedIn(admin), true), 'the saved setting')
        .toEqual({ enabled: true });
      expect(await loadGuestCheckoutOptions(undefined, { baseUrl: apiBase() }), 'the public options')
        .toEqual({ passwordEmail: true });

      const productId = await seedProduct('36.00');
      const guest = await guestSession();
      const { trackingNumber, guestPassword: password, passwordEmail } = await placeGuestOrderFor(guest, productId,
        '36.00', { email: `guest.${randomBytes(6).toString('hex')}@example.test` });
      expect(typeof password === 'string', 'the placement projects the password').toBe(true);
      expect(passwordEmail, 'the placement offers the email').toBe(true);

      const commandId = randomUUID();
      const sent = await sendGuestPasswordEmail(guest.csrfToken, { commandId, trackingNumber, password }, guest.options);
      expect(Object.keys(sent).sort(), 'the send result keys').toEqual(['commandId', 'outcome', 'replayed']);
      expect([sent.commandId === commandId, sent.outcome, sent.replayed], 'the sent result').toEqual([true, 'SENT', false]);
    } finally {
      await saveGuestPasswordEmailSetting(await signedIn(admin), prior);
    }
  }, 180_000);

it.skipIf(!inHarness)(
  'N-44-01 a Moderator finds a guest Order by mobile and by both filters; an invalid Tracking Number is a bounded 400',
  async () => {
    const { mobile } = syntheticAddress();
    const productId = await seedProduct('36.00');
    const { trackingNumber } = await placeGuestOrderFor(await guestSession(), productId, '36.00', { mobile });
    const moderator = await freshUser('sgmod', 'MODERATOR');

    const byMobile = await searchGuestOrders(await signedIn(moderator), { mobile }, 0);
    expect(byMobile).toMatchObject({ page: 0, size: 20, totalItems: 1 });
    expect(byMobile.items.map((item) => item.trackingNumber === trackingNumber), 'the placed Order is listed').toEqual([true]);
    const [row] = byMobile.items;
    expect([row.status, row.mobile === mobile, row.recipientName === 'Synthetic Recipient'], 'the listed fields')
      .toEqual(['PLACED', true, true]);
    expect(Object.keys(row).sort(), 'no credential or binding key')
      .toEqual(['id', 'mobile', 'placedAt', 'recipientName', 'status', 'total', 'trackingNumber']);

    const byBoth = await searchGuestOrders(await signedIn(moderator), { mobile, trackingNumber }, 0);
    expect(byBoth.items.map((item) => item.trackingNumber === trackingNumber), 'both filters find it').toEqual([true]);

    const recorder = recordingFetch();
    const session = await signedIn(moderator, recorder);
    expect(await refusal('an invalid Tracking Number',
      () => searchGuestOrders(session, { trackingNumber: 'MW-IIII-0000' }, 0)))
      .toEqual({ status: 400, code: 'INVALID_REQUEST' });
    expectEnvelope(recorder.last(), 400, 'INVALID_REQUEST', ['MW-IIII-0000']);
  }, 120_000);

it.skipIf(!inHarness)(
  'N-45-01 a regenerated guest password is shown once; a replay and a not-verified check show none, and a stale version is a bounded 409',
  async () => {
    const productId = await seedProduct('36.00');
    const { trackingNumber } = await placeGuestOrderFor(await guestSession(), productId, '36.00');
    const moderator = await freshUser('sgpmod', 'MODERATOR');
    const orderId = await guestOrderId(moderator, trackingNumber);
    const guestAccess = async () => (await staffOrder(moderator, orderId)).guestAccess;
    const note = `Synthetic check ${randomBytes(4).toString('hex')}`;
    const command = (credentialVersion: number, outcome: RegenerationOutcome = 'VERIFIED') => ({
      commandId: randomUUID(), credentialVersion, methods: ['PRODUCTS' as const, 'ADDRESS' as const], outcome, note,
    });

    expect(await guestAccess(), 'a guest Order projects its credential version').toEqual({ credentialVersion: 1 });

    const first = command(1);
    const fresh = await regenerateGuestPassword(await signedIn(moderator), orderId, first);
    expect(Object.keys(fresh).sort(), 'the answer keys')
      .toEqual(['commandId', 'credentialVersion', 'outcome', 'password', 'recordedAt', 'replayed']);
    expect(fresh.password !== null && guestPasswordPattern.test(fresh.password),
      'a fresh verified answer projects the password').toBe(true);
    expect([fresh.commandId === first.commandId, fresh.outcome, fresh.credentialVersion, fresh.replayed], 'the fresh answer')
      .toEqual([true, 'VERIFIED', 2, false]);
    expect(await guestAccess(), 'the detail projects the new version').toEqual({ credentialVersion: 2 });

    const replay = await regenerateGuestPassword(await signedIn(moderator), orderId, first);
    expect(replay.password === null, 'a replay projects no password').toBe(true);
    expect([replay.replayed, replay.credentialVersion, replay.recordedAt === fresh.recordedAt], 'the replay answer')
      .toEqual([true, 2, true]);

    const recorded = await regenerateGuestPassword(await signedIn(moderator), orderId, command(2, 'NOT_VERIFIED'));
    expect(recorded.password === null, 'a not-verified check projects no password').toBe(true);
    expect([recorded.outcome, recorded.credentialVersion, recorded.replayed], 'the not-verified answer')
      .toEqual(['NOT_VERIFIED', 2, false]);
    expect(await guestAccess(), 'a not-verified check leaves the version').toEqual({ credentialVersion: 2 });

    const recorder = recordingFetch();
    const session = await signedIn(moderator, recorder);
    expect(await refusal('a stale version', () => regenerateGuestPassword(session, orderId, command(1))))
      .toEqual({ status: 409, code: 'STALE_UPDATE' });
    expectEnvelope(recorder.last(), 409, 'STALE_UPDATE', [note]);
    expect(await guestAccess(), 'a refused command leaves the version').toEqual({ credentialVersion: 2 });
  }, 180_000);
