import { randomUUID } from 'node:crypto';
import { expect, type APIRequest, type APIRequestContext, type APIResponse, type Locator, type Page, type Response }
  from '@playwright/test';
import type { RequestMatch } from './accountRecoverySupport';
import { errorMessages, type ApiSession } from './apiSession';
import { containmentPattern, guestPasswordPattern, orderIdOf, secretForms } from './checkoutSupport';
import { placeGuestOrder } from './guestOrdersSupport';
import { expectStaffJson, staffOrderRoutes } from './staffOrdersSupport';
import { lowerUuid } from './storefrontSupport';
import { apiUrl, checkedTarget, psql } from './testApi';
import { trackingApi } from './guestTrackingSupport';

/**
 * Ticket 45 (staff regenerates one guest Order's password after manual verification) end-to-end helpers: the test-owned
 * contract of implementation plan sections 3 and 4, pure checks of the command answer, an API client over an
 * `ApiSession`, SQL readers of the audit table that return counts, booleans and versions only, request matchers for
 * `holdNext` and `loseFirstResponse`, the exact UI copy and the page object of the **Guest password** section and its
 * dialog. Independent of production code, so a drift fails here. Not a spec.
 *
 * Privacy: assertion and error messages name the step or the key, never a password, note, mobile or Tracking Number.
 * Comparisons of secrets are boolean. A password a helper reads from the page goes only to the caller's variable.
 */

// ───────────────────────────────────────────── Contract ─────────────────────────────────────────────

/** The command route (plan D1) and the page that hosts the section; neither carries a Tracking Number or a mobile. */
export const guestPasswordRoutes = {
  regenerate: (orderId: string) => `/api/staff/orders/${orderId}/guest-password`,
  staffPage: (orderId: string) => staffOrderRoutes.detailPage(orderId),
} as const;

export const regenerationMethods = ['PRODUCTS', 'ADDRESS', 'CALLBACK', 'OTHER'] as const;
export type RegenerationMethod = typeof regenerationMethods[number];
export const regenerationOutcomes = ['VERIFIED', 'NOT_VERIFIED'] as const;
export type RegenerationOutcome = typeof regenerationOutcomes[number];

/** The command body (plan D2): exactly these five keys. */
export type RegenerateBody = {
  commandId: string; credentialVersion: number; methods: RegenerationMethod[]; outcome: RegenerationOutcome; note: string;
};

/** The `200` answer (plan D8): exactly these six keys, sorted. */
export const regenerateResultKeys = ['commandId', 'credentialVersion', 'outcome', 'password', 'recordedAt', 'replayed'];
export type RegenerateResult = {
  commandId: string; outcome: RegenerationOutcome; recordedAt: string; credentialVersion: number;
  password: string | null; replayed: boolean;
};

/** The staff detail's `guestAccess` projection for a guest Order (plan D9): exactly this one key. */
export const guestAccessKeys = ['credentialVersion'];

/** The longest accepted note (plan D2). */
export const maxNoteLength = 500;

/** A synthetic note with no secret, mobile or Tracking Number in it. */
export const syntheticNote = 'Synthetic check: the caller described the ordered products and the delivery address.';

/** The backend text of the bounded error codes this route answers with (`ID_CONFLICT` from `messages.properties`). */
export const regenerationErrors = {
  ...errorMessages,
  ID_CONFLICT: 'This id is already used by a different record.',
} as const;
export type RegenerationErrorCode = keyof typeof regenerationErrors;

/** The English `staffGuestPassword` strings of plan D9 to D13 and the design as the specs read them. */
export const guestPasswordCopy = {
  heading: 'Guest password',
  sectionText: 'Regenerate only after you verify the caller owns this order. A matching mobile number alone isn\'t enough.',
  regenerate: 'Regenerate password',
  dialogTitle: (trackingNumber: string) => `Regenerate password · ${trackingNumber}`,
  methodsLegend: 'How did you verify?',
  methods: {
    PRODUCTS: 'Caller described the ordered products',
    ADDRESS: 'Caller confirmed the delivery address',
    CALLBACK: 'Call-back to the checkout mobile',
    OTHER: 'Other',
  } satisfies Record<RegenerationMethod, string>,
  noteLabel: 'Reason and notes',
  noteHint: 'Don\'t write the password, ID document numbers or payment details here.',
  outcomeLegend: 'Outcome',
  outcomes: { VERIFIED: 'Verified', NOT_VERIFIED: 'Not verified · record only' } satisfies Record<RegenerationOutcome, string>,
  cancel: 'Cancel',
  record: 'Record verification',
  shownOnce: 'Shown once, to you only. Read it to the verified customer now. The old password and any open tracking '
    + 'sessions for this order stop working. Other orders are unaffected.',
  copy: 'Copy',
  copied: 'Copied',
  done: 'Done',
  notVerified: 'Verification recorded. The password wasn\'t changed.',
  replayed: 'The password was regenerated, but it can\'t be shown again. If the customer doesn\'t have it, regenerate again.',
  stale: 'The password changed meanwhile. Review the order before regenerating.',
  uncertain: 'We couldn\'t confirm the result. Try again.',
  validation: {
    methods: 'Choose how you verified the caller.',
    note: 'Enter the reason and notes.',
    outcome: 'Choose the outcome.',
  },
} as const;

// ───────────────────────────────────────────── Pure checks ─────────────────────────────────────────────

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A valid command body for a guest Order at `version`: a fresh lower-case UUID, `methods ['PRODUCTS']`, `VERIFIED` and
 * the synthetic note. `overrides` replaces or adds any key, so a test can also build an invalid body (`as` is the
 * caller's: the result is typed loosely for that reason).
 */
export function regenerateBody(version: number, overrides: Record<string, unknown> = {}): RegenerateBody {
  return {
    commandId: randomUUID(), credentialVersion: version, methods: ['PRODUCTS'], outcome: 'VERIFIED', note: syntheticNote,
    ...overrides,
  } as RegenerateBody;
}

/** `body` with `key` removed (a missing-key case). */
export function withoutKey(body: RegenerateBody, key: keyof RegenerateBody): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...body };
  delete rest[key];
  return rest;
}

/**
 * Asserts a `200` command answer (plan D8) and returns the password it carries (`null` when none): exactly the six keys;
 * `commandId` a lower-case UUID (equal to `expected.commandId` when given); the `outcome`; `recordedAt` a UTC instant
 * (equal to `expected.recordedAt` when given, as a replay must repeat it); `credentialVersion` equal to `expected.version`;
 * `replayed` as expected; and `password` in the display form `XXXX-XXXX-XXXX` only when the answer is fresh and
 * `VERIFIED`, else `null`. Failure messages name keys, never the password.
 */
export function expectRegenerated(body: unknown, expected: {
  outcome: RegenerationOutcome; replayed: boolean; version: number; commandId?: string; recordedAt?: string;
}): string | null {
  expect(isObject(body), 'the answer is a JSON object').toBe(true);
  expect(Object.keys(body as object).sort(), 'answer keys').toEqual(regenerateResultKeys);
  const answer = body as RegenerateResult;
  expect(typeof answer.commandId === 'string' && lowerUuid.test(answer.commandId), 'commandId is a lower-case UUID').toBe(true);
  if (expected.commandId !== undefined) expect(answer.commandId === expected.commandId, 'commandId is the sent one').toBe(true);
  expect(answer.outcome, 'outcome').toBe(expected.outcome);
  expect(typeof answer.recordedAt === 'string' && answer.recordedAt.length <= 40 && /Z$/.test(answer.recordedAt)
    && !Number.isNaN(Date.parse(answer.recordedAt)), 'recordedAt is a UTC instant').toBe(true);
  if (expected.recordedAt !== undefined) expect(answer.recordedAt === expected.recordedAt, 'recordedAt is the original').toBe(true);
  expect(answer.credentialVersion, 'credentialVersion').toBe(expected.version);
  expect(answer.replayed, 'replayed').toBe(expected.replayed);
  const fresh = expected.outcome === 'VERIFIED' && !expected.replayed;
  if (fresh) {
    expect(typeof answer.password === 'string' && guestPasswordPattern.test(answer.password), 'password has the display form')
      .toBe(true);
    return answer.password;
  }
  expect(answer.password === null, 'a replay or a not-verified answer carries no password').toBe(true);
  return null;
}

/**
 * The bounded error envelope of a command answer: `status`, `no-store`, exactly `code`, `message` and `requestId`, the
 * backend's message for `code` and the `requestId` echoed in `X-Request-ID`; nothing of the request is echoed (`absent`
 * values must not occur in the text). Works on API and page responses.
 */
export async function expectRegenerationError(response: APIResponse | Response, status: number,
  code: RegenerationErrorCode, absent: string[] = []): Promise<void> {
  expect(response.status(), `status for ${code}`).toBe(status);
  const headers = response.headers();
  expect(headers['cache-control'] ?? '', `Cache-Control for ${code}`).toMatch(/(^|[\s,])no-store($|[\s,])/);
  const text = await response.text();
  for (const [index, value] of absent.entries()) {
    expect(text.includes(value), `the ${code} answer echoes no request value ${index}`).toBe(false);
  }
  const body = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(body).sort(), 'error envelope keys').toEqual(['code', 'message', 'requestId']);
  expect(body.code, 'error code').toBe(code);
  expect(body.message, `message for ${code}`).toBe(regenerationErrors[code]);
  expect(typeof body.requestId === 'string' && body.requestId === headers['x-request-id'], 'requestId echoes X-Request-ID')
    .toBe(true);
}

/**
 * A staff detail answer's `guestAccess` (plan D9): `null` for an account Order, exactly `{credentialVersion}` for a guest
 * Order (no history, note, method or password anywhere under it). Returns the version, or null for an account Order.
 */
export function expectGuestAccess(detail: unknown, kind: 'GUEST' | 'ACCOUNT', version?: number): number | null {
  expect(isObject(detail) && 'guestAccess' in detail, 'the detail has a guestAccess key').toBe(true);
  const access = (detail as Record<string, unknown>).guestAccess;
  if (kind === 'ACCOUNT') {
    expect(access, 'an account Order has no guestAccess').toBeNull();
    return null;
  }
  expect(isObject(access), 'guestAccess is an object').toBe(true);
  expect(Object.keys(access as object).sort(), 'guestAccess keys').toEqual(guestAccessKeys);
  const current = (access as { credentialVersion: unknown }).credentialVersion;
  expect(typeof current === 'number' && Number.isInteger(current) && current >= 1, 'credentialVersion is an integer from 1')
    .toBe(true);
  if (version !== undefined) expect(current, 'credentialVersion is the expected one').toBe(version);
  return current as number;
}

// ───────────────────────────────────────────── API ─────────────────────────────────────────────

/**
 * The command route over `session` (its Bearer, refreshed when old). `regenerate` sends `body` as JSON; `send` sends any
 * string body and content type, for malformed input. Both return the raw response.
 */
export function guestPasswordApi(session: ApiSession) {
  return {
    regenerate: (orderId: string, body: unknown) => session.call('POST', guestPasswordRoutes.regenerate(orderId), {
      data: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
    }),
    send: (orderId: string, data: string, contentType = 'application/json', token?: string | null) =>
      session.call('POST', guestPasswordRoutes.regenerate(orderId), {
        data, headers: { 'Content-Type': contentType }, ...(token === undefined ? {} : { token }),
      }),
  };
}
export type GuestPasswordApi = ReturnType<typeof guestPasswordApi>;

/**
 * Sends any method to `path` on the API origin from `http` (no session), with an optional Bearer `token`. For the
 * anonymous and wrong-method cases, which `ApiSession.call` cannot send (`HEAD`, `DELETE`).
 */
export function sendRaw(http: APIRequestContext, method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE', path: string,
  options: { token?: string | null; data?: string; headers?: Record<string, string> } = {}): Promise<APIResponse> {
  return http.fetch(`${apiUrl}${path}`, {
    method, data: options.data, failOnStatusCode: false,
    headers: { ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}), ...options.headers },
  });
}

/** Sends one valid command as `session` and returns the raw response, so a test can assert any status. */
export function commandAs(session: ApiSession, orderId: string, body: unknown): Promise<APIResponse> {
  return guestPasswordApi(session).regenerate(orderId, body);
}

/**
 * Sends `body` as `session` and checks the `200` through `expectStaffJson` (status, `no-store`, request id, no cookie) and
 * `expectRegenerated`. Returns the parsed answer and the password it carries (`null` when none); the caller keeps the
 * password in a variable and never prints it.
 */
export async function expectRegenerationResponse(response: APIResponse | Response, expected: {
  outcome: RegenerationOutcome; replayed: boolean; version: number; commandId?: string; recordedAt?: string;
}): Promise<{ answer: RegenerateResult; password: string | null }> {
  const answer = await expectStaffJson(response, 200);
  const password = expectRegenerated(answer, expected);
  return { answer: answer as RegenerateResult, password };
}

/**
 * A fresh `VERIFIED` regeneration of `orderId` at `version` by `session`: sends a new body, checks the answer (version
 * `version + 1`, not a replay) and returns the body sent, the answer and the new password.
 */
export async function regenerateFresh(session: ApiSession, orderId: string, version: number,
  overrides: Record<string, unknown> = {}): Promise<{ body: RegenerateBody; answer: RegenerateResult; password: string }> {
  const body = regenerateBody(version, overrides);
  const { answer, password } = await expectRegenerationResponse(await commandAs(session, orderId, body),
    { outcome: 'VERIFIED', replayed: false, version: version + 1, commandId: body.commandId });
  expect(password !== null, 'a fresh verified answer carries a password').toBe(true);
  return { body, answer, password: password! };
}

/** A synthetic guest Order for a case: its Tracking Number, id, once-only placement password and `placedAt`. */
export type RegenerationOrder = { trackingNumber: string; orderId: string; password: string; placedAt: string };

/** Places one guest Order of `product` with checkout `mobile` through the real checkout and looks up its id. */
export async function placeRegenerationOrder(playwright: { request: APIRequest }, product: { id: string },
  mobile: string): Promise<RegenerationOrder> {
  const placed = await placeGuestOrder(playwright, product, mobile);
  return { ...placed, orderId: orderIdOf(placed.trackingNumber) };
}

/**
 * The status of a Ticket 30 `/api/guest-orders/lookup` with `password` for `trackingNumber`, from a fresh request context
 * (`204` opens the Order, `401` is the one refusal). Counts one lookup toward the Order's attempt limit, so a case keeps
 * the number of lookups per Order small. Neither value is printed.
 */
export async function guestLookupStatus(playwright: { request: APIRequest }, trackingNumber: string,
  password: string): Promise<number> {
  const http = await playwright.request.newContext({ baseURL: apiUrl });
  try {
    return (await trackingApi(http).lookup({ trackingNumber, password })).status();
  } finally {
    await http.dispose();
  }
}

// ───────────────────────────────────────────── Database ─────────────────────────────────────────────

/** One audit row as `regenerationAudit` reports it: no note, no secret. */
export type RegenerationRow = {
  outcome: RegenerationOutcome; methods: string; expectedVersion: number; credentialVersion: number | null;
  actor: string | null; hasRequestId: boolean;
};

/** What `regenerationAudit` returns for one Order: counts, booleans and versions only. */
export type RegenerationAudit = {
  rows: number; verified: number; notVerified: number; entries: RegenerationRow[];
  /** Any row's text holds `$argon2id` or one of the `secrets` in any case form. */
  holdsSecret: boolean;
  /** Every row has a non-blank stored note (never returned). */
  notesStored: boolean;
};

function checkedOrderId(helper: string, orderId: string): string {
  if (!lowerUuid.test(orderId)) throw new Error(`${helper} accepts only a lower-case Order id`);
  return orderId;
}

/**
 * The `guest_password_regenerations` rows of `orderId` (plan D7), oldest first, as counts, versions, sorted method
 * names and booleans; never the note or a secret. `secrets` (passwords) are matched case-insensitively in every form
 * (`secretForms`) against the whole row's text, with `$argon2id`, and only the boolean result is returned.
 */
export function regenerationAudit(orderId: string, secrets: string[] = []): RegenerationAudit {
  const schema = checkedTarget('regenerationAudit');
  checkedOrderId('regenerationAudit', orderId);
  const patterns = ['%$argon2id%', ...secrets.flatMap(secretForms).map(containmentPattern)];
  const array = `ARRAY[${patterns.map((pattern) => `'${pattern}'`).join(', ')}]`;
  const json = psql(`SELECT coalesce(json_agg(json_build_object('outcome', r.outcome, 'methods', r.methods,`
    + ` 'expectedVersion', r.expected_version, 'credentialVersion', r.credential_version, 'actor', u.username,`
    + ` 'hasRequestId', r.request_id IS NOT NULL, 'holdsSecret', r::text ILIKE ANY (${array}),`
    + ` 'noteStored', length(btrim(r.note)) > 0) ORDER BY r.occurred_at, r.id), '[]'::json)`
    + ` FROM ${schema}.guest_password_regenerations r LEFT JOIN ${schema}.users u ON u.id = r.actor_user_id`
    + ` WHERE r.order_id = '${orderId}';`);
  if (!json) throw new Error('regenerationAudit returned no database projection');
  const found = JSON.parse(json) as (RegenerationRow & { holdsSecret: boolean; noteStored: boolean })[];
  return {
    rows: found.length,
    verified: found.filter((row) => row.outcome === 'VERIFIED').length,
    notVerified: found.filter((row) => row.outcome === 'NOT_VERIFIED').length,
    entries: found.map(({ outcome, methods, expectedVersion, credentialVersion, actor, hasRequestId }) =>
      ({ outcome, methods, expectedVersion, credentialVersion, actor, hasRequestId })),
    holdsSecret: found.some((row) => row.holdsSecret),
    notesStored: found.every((row) => row.noteStored),
  };
}

/** How many audit rows (any Order) carry `commandId`: 0 or 1 (the command id is the primary key). */
export function auditRowsOfCommand(commandId: string): number {
  const schema = checkedTarget('auditRowsOfCommand');
  if (!lowerUuid.test(commandId)) throw new Error('auditRowsOfCommand accepts only a lower-case command id');
  return Number(psql(`SELECT count(*) FROM ${schema}.guest_password_regenerations WHERE id = '${commandId}';`));
}

/**
 * An MD5 of the account Customer's whole `users` row (the password hash, the version and every other column) for the
 * User whose profile mobile is `mobile`; one value, never the row. Equal before and after proves nothing rewrote it.
 */
export function userCredentialFingerprint(mobile: string): string {
  const schema = checkedTarget('userCredentialFingerprint');
  if (!/^[0-9]{11}$/.test(mobile)) throw new Error('userCredentialFingerprint accepts only a mobile');
  const value = psql(`SELECT md5(string_agg(u::text, '|' ORDER BY u.id)) FROM ${schema}.users u WHERE u.mobile = '${mobile}';`);
  if (!/^[0-9a-f]{32}$/.test(value)) throw new Error('userCredentialFingerprint found no User');
  return value;
}

// ───────────────────────────────────────────── Requests ─────────────────────────────────────────────

const regeneratePath = /^\/api\/staff\/orders\/[^/]+\/guest-password$/;

/** `POST /api/staff/orders/{orderId}/guest-password` on the API origin, for `holdNext` and `loseFirstResponse`. */
export const isRegenerateRequest: RequestMatch = (url, method) => method === 'POST' && url.origin === apiUrl
  && regeneratePath.test(url.pathname);

/** The next answered (not `401`) command response of the page; start it before the action. */
export function regenerateResponseWhere(page: Page): Promise<Response> {
  return page.waitForResponse((response) => response.status() !== 401
    && isRegenerateRequest(new URL(response.url()), response.request().method()), { timeout: 30_000 });
}

/** The command body of a recorded request's text, checked to be the five-key shape; the note is never printed. */
export function expectSentCommand(text: string | null): RegenerateBody {
  expect(text !== null, 'the command request has a body').toBe(true);
  const body = JSON.parse(text!) as unknown;
  expect(isObject(body), 'the command body is a JSON object').toBe(true);
  expect(Object.keys(body as object).sort(), 'command keys').toEqual(['commandId', 'credentialVersion', 'methods', 'note', 'outcome']);
  expect(lowerUuid.test((body as RegenerateBody).commandId), 'the sent commandId is a lower-case UUID').toBe(true);
  return body as RegenerateBody;
}

// ───────────────────────────────────────────── Pages ─────────────────────────────────────────────

/**
 * `guestPasswordPattern` without anchors, to find a password inside a longer text node. An upper-case letter, digit or
 * hyphen may not touch it on either side: an element's text joins its children with no space, so two adjacent Tracking
 * Numbers ("…MW-1FXT-Z7M3MW-1FXT-Z7M3…") would otherwise read as a password.
 */
const passwordInText = /(?<![0-9A-Z-])[0-9A-HJKMNP-TV-Z]{4}(?:-[0-9A-HJKMNP-TV-Z]{4}){2}(?![0-9A-Z-])/;

/** The **Guest password** section of `/staff/orders/{orderId}` and its dialog (plan D9 to D13; design `staff-guest-orders.html`). */
export function guestPasswordUi(page: Page) {
  const main = page.getByRole('main');
  const section = main.locator('section').filter({ has: page.getByRole('heading', { name: guestPasswordCopy.heading, exact: true }) });
  const dialog = page.getByRole('dialog');
  const methods = dialog.getByRole('group', { name: guestPasswordCopy.methodsLegend, exact: true });
  const outcomes = dialog.getByRole('group', { name: guestPasswordCopy.outcomeLegend, exact: true });
  const method = (name: RegenerationMethod) => methods.getByRole('checkbox', { name: guestPasswordCopy.methods[name], exact: true });
  const outcome = (name: RegenerationOutcome) => outcomes.getByRole('radio', { name: guestPasswordCopy.outcomes[name], exact: true });
  return {
    main,
    section,
    sectionHeading: main.getByRole('heading', { name: guestPasswordCopy.heading, exact: true }),
    sectionText: section.getByText(guestPasswordCopy.sectionText, { exact: true }),
    /** The section's **Regenerate password** button (never the dialog's heading). */
    regenerate: section.getByRole('button', { name: guestPasswordCopy.regenerate, exact: true }),
    dialog,
    /** The dialog's title for one Order; failure output of a locator may show the Tracking Number, a message never does. */
    dialogHeading: (trackingNumber: string) => dialog.getByRole('heading', { name: guestPasswordCopy.dialogTitle(trackingNumber), exact: true }),
    anyDialogHeading: dialog.getByRole('heading', { name: /^Regenerate password · / }),
    methods,
    method,
    note: dialog.getByRole('textbox', { name: guestPasswordCopy.noteLabel, exact: true }),
    noteHint: dialog.getByText(guestPasswordCopy.noteHint, { exact: true }),
    outcomes,
    outcome,
    cancel: dialog.getByRole('button', { name: guestPasswordCopy.cancel, exact: true }),
    record: dialog.getByRole('button', { name: guestPasswordCopy.record, exact: true }),
    /** The once-only panel: its statement, the password element, **Copy**, the copy status and **Done**. */
    shownOnce: dialog.getByText(guestPasswordCopy.shownOnce, { exact: true }),
    password: dialog.locator('[translate="no"]').filter({ hasText: passwordInText }),
    copy: dialog.getByRole('button', { name: guestPasswordCopy.copy, exact: true }),
    copied: dialog.getByRole('status').filter({ hasText: guestPasswordCopy.copied }),
    done: dialog.getByRole('button', { name: guestPasswordCopy.done, exact: true }),
    /** Notices inside the dialog (not-verified, replay, uncertain) and the page warning after a `409`. */
    notVerified: dialog.getByText(guestPasswordCopy.notVerified, { exact: true }),
    replayed: dialog.getByText(guestPasswordCopy.replayed, { exact: true }),
    uncertain: dialog.getByText(guestPasswordCopy.uncertain, { exact: true }),
    stale: main.getByText(guestPasswordCopy.stale, { exact: true }),
    /** One inline validation message (plan D13) by its text, inside the dialog. */
    invalid: (text: string) => dialog.getByText(text, { exact: true }),
    validation: guestPasswordCopy.validation,
    /** Any password-shaped text in `locator`'s scope, for the "nothing shown after Done" checks. */
    anyPassword: (scope: Locator) => scope.getByText(passwordInText),
  };
}
export type GuestPasswordUi = ReturnType<typeof guestPasswordUi>;

/** What `regenerateInPage` returns: the command answer, the body the page sent and the password the panel showed. */
export type PageRegeneration = {
  response: Response; sent: RegenerateBody;
  /** The password in the panel after a fresh verified answer, equal to the answer's `password`; else null. Never print it. */
  password: string | null;
};

/**
 * Fills the dialog (opening it from the section when it is closed), presses **Record verification** and returns the
 * command response, the body sent and, after a fresh `200` with a password, the password the secret panel shows (checked
 * equal to the answer's). The password goes only to the caller's variable. The `409` or any other answer is returned
 * unchecked, so the caller asserts it.
 */
export async function regenerateInPage(page: Page, input: {
  methods: RegenerationMethod[]; outcome: RegenerationOutcome; note: string;
}): Promise<PageRegeneration> {
  const ui = guestPasswordUi(page);
  if (!await ui.dialog.isVisible()) {
    await ui.regenerate.click();
    await expect(ui.dialog).toBeVisible();
  }
  for (const name of input.methods) await ui.method(name).check();
  await ui.note.fill(input.note);
  await ui.outcome(input.outcome).check();
  const answered = regenerateResponseWhere(page);
  await ui.record.click();
  const response = await answered;
  const sent = expectSentCommand(response.request().postData());
  let password: string | null = null;
  if (response.status() === 200) {
    const answer = JSON.parse(await response.text()) as { password: string | null };
    if (answer.password !== null) {
      await expect(ui.password, 'the panel shows the password').toBeVisible();
      const shown = ((await ui.password.first().textContent()) ?? '').trim();
      expect(shown === answer.password, 'the panel shows the answered password').toBe(true);
      password = shown;
    }
  }
  return { response, sent, password };
}
