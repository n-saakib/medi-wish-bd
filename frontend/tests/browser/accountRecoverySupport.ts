import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type APIResponse, type Locator, type Page, type Request } from '@playwright/test';
import { formatDateTime } from '../../src/lib/dateTime';
import { AddressApi, expectAddressBook, syntheticAddress, type AddressCreate } from './addressSupport';
import type { ApiSession } from './apiSession';
import { expectError, ProfileApi, storedProfile, syntheticFullName } from './profileSupport';
import { copyPattern } from './storefrontSupport';
import type { Customer } from './support';
import { apiUrl, checkedTarget, psql } from './testApi';

export { formatDateTime };

/**
 * Ticket 07 (support-assisted account recovery) browser-test helpers: the plan §0 copy and contract key sets, raw API
 * wrappers, guarded SQL readers, page objects, network control and the page recorder the specs share. Not a spec.
 * No helper prints a recovery code, password or contact; assertion messages name the step, not the value.
 */

export type RecoveryMethod = 'VIDEO_CALL' | 'IN_PERSON';
export type RecoveryOutcome = 'VERIFIED' | 'NOT_VERIFIED';
export type Eligibility = 'ELIGIBLE' | 'SELF' | 'NOT_CUSTOMER';

/**
 * Plan §0 UI labels (`messages/en.json`, typographic apostrophes). Match text that holds an apostrophe with
 * `copyPattern` from `storefrontSupport.ts`, which accepts either apostrophe.
 */
export const recoveryCopy = {
  card: {
    heading: 'Account recovery',
    hint: 'For a customer who can’t sign in. Check their identity first.',
    start: 'Start recovery check',
    chip: (time: string) => `Code issued · expires ${time}`,
    self: 'You can’t recover your own account.',
    notCustomer: 'Only customer accounts can be recovered here.',
    history: 'Previous checks',
    empty: 'No recovery checks yet.',
    codeUsed: (time: string) => `Code used ${time}`,
    loadError: 'Recovery details couldn’t load.',
    retry: 'Retry',
  },
  methods: { VIDEO_CALL: 'Video call', IN_PERSON: 'In person' },
  outcomes: { VERIFIED: 'Identity confirmed', NOT_VERIFIED: 'Couldn’t confirm' },
  dialog: {
    title: 'Recovery check',
    guidance: 'Check government photo ID against the profile name and date of birth. Ask for the registered mobile'
      + ' number and one saved delivery address. Don’t record ID numbers.',
    methodLegend: 'How did you check?',
    resultLegend: 'Result',
    password: 'Your password',
    cancel: 'Cancel',
    save: 'Save check',
    saving: 'Saving…',
    passwordWrong: 'Your password is wrong.',
    tooManyAttempts: 'Too many wrong passwords. Try again later.',
    refused: 'This account can’t be recovered here.',
    conflict: 'This check changed. Close it and start again.',
    accessDenied: 'You no longer have access to this.',
    saveFailed: 'We couldn’t save the check. Try again.',
    issuedHeading: 'Read this to the customer',
    username: 'Username',
    code: 'Recovery code',
    issuedText: (time: string) => `It works once and expires at ${time}. It won’t be shown again.`,
    notVerified: 'Check saved. No code was issued.',
    replayed: 'This check was already saved. Its code can’t be shown again. Start a new check if the customer still'
      + ' needs one.',
    done: 'Done',
  },
  page: {
    title: 'Recover your account',
    intro: 'Contact Medi Wish support. After checking your identity, they’ll give you a recovery code.',
    username: 'Username',
    code: 'Recovery code',
    codePlaceholder: 'XXXX-XXXX-XXXX',
    newPassword: 'New password',
    passwordHint: '6 to 30 characters.',
    passwordTooLong: 'That password is longer than 30 characters, so it was cleared. Enter 6 to 30 characters.',
    submit: 'Change password',
    submitting: 'Changing…',
    codeInvalid: 'That code is wrong or has expired. Ask support for a new code.',
    checkDetails: 'Check your details and try again.',
    /** The existing `errors.genericError` text, shown for a network failure (plan §4.8 "generic retry"). */
    networkError: 'The request could not be completed.',
    success: 'Your password is changed.',
    successText: 'Sign in with your new password. You’re signed out on every device.',
    signIn: 'Sign in',
  },
  forgot: 'Forgot?',
} as const;

/** The backend's `messages.properties` text for the two new error codes (plan §4.6), for `expectError(…, message)`. */
export const recoveryErrorMessages = {
  RECOVERY_REFUSED: 'This account can\'t be recovered here.',
  RECOVERY_CODE_INVALID: 'That code is wrong or has expired. Ask support for a new code.',
} as const;

/** A displayed recovery code: 12 Crockford base32 symbols (no I, L, O, U) as `XXXX-XXXX-XXXX`. */
export const codePattern = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

/** `copyPattern` without its anchors: `text` inside a longer text, with either apostrophe. */
export function looseCopy(text: string): RegExp {
  return new RegExp(copyPattern(text).source.slice(1, -1));
}

/**
 * A copy template with any `{time}` text, unanchored. Plan §0 pins the chip's time to `formatDateTime`; the dialog's
 * and the history row's time format is not pinned, so tests match those with this.
 */
export function anyTimeCopy(template: (time: string) => string): RegExp {
  const marker = '\u0000';
  return new RegExp(looseCopy(template(marker)).source.replace(marker, '.+?'));
}

/** The card's "Code issued · expires {time}" chip, whatever the time. */
export const chipPattern = anyTimeCopy(recoveryCopy.card.chip);

const crockford = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A well-formed code in display form that differs from `code`. */
export function otherCode(code = ''): string {
  for (;;) {
    const symbols = Array.from({ length: 12 }, () => crockford[randomInt(crockford.length)]).join('');
    const display = symbols.match(/.{4}/g)!.join('-');
    if (display !== code) return display;
  }
}

/** A new password inside the 6 to 30 character rule, unique to the call. */
export function newPassword(): string {
  return `Recovered-${randomBytes(8).toString('hex')}`;
}

/** A recovery target as the e2e plan's Data section describes it. */
export type RecoveryTarget = { user: Customer; id: string; address: AddressCreate };

/** A registered Customer with a full name, a date of birth and one saved (default) address, and their User id. */
export async function recoveryTarget(request: APIRequestContext): Promise<RecoveryTarget> {
  const owner = await ProfileApi.register(request);
  await owner.save({ fullName: syntheticFullName(), dateOfBirth: '1988-06-21' });
  const address = syntheticAddress({ isDefault: true });
  await expectAddressBook(await AddressApi.forUser(request, owner.user).create(address), 201);
  return { user: owner.user, id: storedProfile(owner.user.username).id, address };
}

/**
 * `profileSupport.ts` `expectError` for responses that may carry a secret: the status is asserted first with a message
 * that names the step, so a wrong `200` body (which can hold a code) is never printed.
 */
export async function expectRecoveryError(response: APIResponse, status: number, code: string, message?: string):
  Promise<{ code: string; message: string; requestId: string }> {
  expect(response.status(), `the ${code} status`).toBe(status);
  return expectError(response, status, code, message);
}

/** Exact, sorted key sets of the check result, the overview and one history row (plan §4.3, §4.4). */
export const checkResultKeys = ['checkId', 'codeExpiresAt', 'method', 'outcome', 'recordedAt', 'recoveryCode',
  'replayed', 'username'];
export const overviewKeys = ['checks', 'eligibility', 'pendingCodeExpiresAt'];
export const historyKeys = ['actorUsername', 'checkId', 'completedAt', 'method', 'outcome', 'recordedAt'];

export type CheckResult = {
  checkId: string;
  recordedAt: string;
  method: RecoveryMethod;
  outcome: RecoveryOutcome;
  username: string;
  recoveryCode: string | null;
  codeExpiresAt: string | null;
  replayed: boolean;
};
export type RecoveryHistoryRow = {
  checkId: string;
  recordedAt: string;
  actorUsername: string | null;
  method: RecoveryMethod;
  outcome: RecoveryOutcome;
  completedAt: string | null;
};
export type RecoveryOverview = {
  eligibility: Eligibility;
  pendingCodeExpiresAt: string | null;
  checks: RecoveryHistoryRow[];
};

/** The Admin read and check route of one User, and the public completion route (plan §0). */
export function recoveryPath(userId: string): string {
  return `/api/admin/users/${userId}/account-recovery`;
}
export const completionPath = '/api/auth/account-recovery/complete';

const checkRoute = /^\/api\/admin\/users\/[^/]+\/account-recovery$/;

/** Whether an API path is one of "the recovery routes": the Admin overview and check route or the completion route. */
export function isRecoveryRoute(path: string): boolean {
  return checkRoute.test(path) || path === completionPath;
}

// ---------------------------------------------------------------------------------------------------------------
// API wrappers; each returns the raw response for the caller to check.
// ---------------------------------------------------------------------------------------------------------------

/** `POST /api/admin/users/{userId}/account-recovery`; `commandId` defaults to a new UUID. */
export function recordCheck(admin: ApiSession, userId: string, check: {
  method: RecoveryMethod; outcome: RecoveryOutcome; password: string; commandId?: string;
}): Promise<APIResponse> {
  const { method, outcome, password, commandId = randomUUID() } = check;
  return admin.call('POST', recoveryPath(userId), { data: { commandId, method, outcome, password } });
}

/** `GET /api/admin/users/{userId}/account-recovery`. */
export function recoveryOverview(admin: ApiSession, userId: string): Promise<APIResponse> {
  return admin.call('GET', recoveryPath(userId));
}

/** `POST /api/auth/account-recovery/complete`, anonymous and without a CSRF token. */
export function completeRecovery(request: APIRequestContext, completion: {
  username: string; recoveryCode: string; newPassword: string;
}): Promise<APIResponse> {
  const { username, recoveryCode, newPassword } = completion;
  return request.post(`${apiUrl}${completionPath}`, { data: { username, recoveryCode, newPassword } });
}

// ---------------------------------------------------------------------------------------------------------------
// SQL readers. Each calls `checkedTarget` before building SQL; usernames and ids are checked before they reach it.
// ---------------------------------------------------------------------------------------------------------------

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One `account_recovery_checks` row; `actor` and `target` are usernames, null once that User is deleted. */
export type RecoveryCheckRow = {
  checkId: string;
  outcome: RecoveryOutcome;
  method: RecoveryMethod;
  actor: string | null;
  target: string | null;
  requestId: string | null;
  completedAt: string | null;
  codeHashIsNull: boolean;
};

function checkRowsSql(schema: string, where: string): string {
  return `SELECT coalesce(json_agg(json_build_object('checkId', c.id, 'outcome', c.outcome, 'method', c.method,`
    + ` 'actor', a.username, 'target', t.username, 'requestId', c.request_id, 'completedAt', c.completed_at,`
    + ` 'codeHashIsNull', c.code_hash IS NULL) ORDER BY c.occurred_at, c.id), '[]'::json)`
    + ` FROM ${schema}.account_recovery_checks c LEFT JOIN ${schema}.users t ON t.id = c.target_user_id`
    + ` LEFT JOIN ${schema}.users a ON a.id = c.actor_user_id WHERE ${where};`;
}

function parsedRows<T>(output: string): T[] {
  if (!output) throw new Error('Missing recovery database projection');
  return JSON.parse(output) as T[];
}

/** The check rows whose target is `username`, oldest first. */
export function recoveryCheckRows(username: string): RecoveryCheckRow[] {
  const schema = checkedTarget('recoveryCheckRows', username);
  return parsedRows(psql(checkRowsSql(schema, `t.username = '${username}'`)));
}

/** The check rows with these ids, oldest first; finds the rows of a deleted User (target null). */
export function recoveryCheckRowsById(checkIds: string[]): RecoveryCheckRow[] {
  const schema = checkedTarget('recoveryCheckRowsById');
  if (!checkIds.every((id) => uuidPattern.test(id))) throw new Error('recoveryCheckRowsById accepts only UUID ids');
  if (checkIds.length === 0) return [];
  return parsedRows(psql(checkRowsSql(schema, `c.id IN (${checkIds.map((id) => `'${id}'::uuid`).join(', ')})`)));
}

const liveRow = (schema: string, username: string) => `FROM ${schema}.account_recovery_checks c`
  + ` JOIN ${schema}.users t ON t.id = c.target_user_id WHERE t.username = '${username}' AND c.code_hash IS NOT NULL`;

/**
 * The live code of `username` (its hash still set), or null. `expiresInMs` is negative once it has expired but no
 * completion attempt has ended it yet.
 */
export function liveCode(username: string): { expiresInMs: number; wrongCodes: number } | null {
  const schema = checkedTarget('liveCode', username);
  const row = psql(`SELECT json_build_object('expiresInMs',`
    + ` round(extract(epoch FROM c.code_expires_at - clock_timestamp()) * 1000), 'wrongCodes', c.wrong_codes)`
    + ` ${liveRow(schema, username)};`);
  return row ? JSON.parse(row) as { expiresInMs: number; wrongCodes: number } : null;
}

/**
 * Expires the live code of `username`: `occurred_at` moves to 31 minutes ago and `code_expires_at` to 1 minute ago,
 * because `ck_account_recovery_checks_verified` requires `code_expires_at > occurred_at`.
 */
export function expireLiveCode(username: string): void {
  const schema = checkedTarget('expireLiveCode', username);
  const moved = psql(`UPDATE ${schema}.account_recovery_checks c SET occurred_at = now() - interval '31 minutes',`
    + ` code_expires_at = now() - interval '1 minute' FROM ${schema}.users t WHERE t.id = c.target_user_id`
    + ` AND t.username = '${username}' AND c.code_hash IS NOT NULL RETURNING c.id;`);
  if (!moved) throw new Error('No live recovery code to expire');
}

/** One `security_audit_events` row of a type this ticket asserts. */
export type RecoveryAuditRow = { eventType: string; occurredAt: string; sessionId: string | null; requestId: string | null };

/**
 * The `ACCOUNT_RECOVERY_CODE_FAILED`, `ACCOUNT_RECOVERY_COMPLETED` and `CURRENT_PASSWORD_FAILED` rows whose subject is
 * `username`, oldest first.
 */
export function recoveryAuditRows(username: string): RecoveryAuditRow[] {
  const schema = checkedTarget('recoveryAuditRows', username);
  return parsedRows(psql(`SELECT coalesce(json_agg(json_build_object('eventType', e.event_type,`
    + ` 'occurredAt', e.occurred_at, 'sessionId', e.session_id, 'requestId', e.request_id)`
    + ` ORDER BY e.occurred_at, e.id), '[]'::json) FROM ${schema}.security_audit_events e`
    + ` JOIN ${schema}.users u ON u.id = e.subject_user_id WHERE u.username = '${username}' AND e.event_type IN`
    + ` ('ACCOUNT_RECOVERY_CODE_FAILED', 'ACCOUNT_RECOVERY_COMPLETED', 'CURRENT_PASSWORD_FAILED');`));
}

/** The User's `current_password_attempt_limits` row, or null when there is none. */
export function passwordAttemptRow(username: string): { attempts: number; windowStartedAt: string } | null {
  const schema = checkedTarget('passwordAttemptRow', username);
  const row = psql(`SELECT json_build_object('attempts', l.attempts, 'windowStartedAt', l.window_started_at)`
    + ` FROM ${schema}.current_password_attempt_limits l JOIN ${schema}.users u ON u.id = l.user_id`
    + ` WHERE u.username = '${username}';`);
  return row ? JSON.parse(row) as { attempts: number; windowStartedAt: string } : null;
}

/** An MD5 of the stored password verifier: equal before and after means the password did not change. */
export function passwordFingerprint(username: string): string {
  const schema = checkedTarget('passwordFingerprint', username);
  const fingerprint = psql(`SELECT md5(password_hash) FROM ${schema}.users WHERE username = '${username}';`);
  if (!fingerprint) throw new Error('No synthetic User to fingerprint');
  return fingerprint;
}

/** Every row of `account_recovery_checks` and `security_audit_events` in this run's schema as text, for secret scans. */
export function recordTablesText(): string {
  const schema = checkedTarget('recordTablesText');
  return ['account_recovery_checks', 'security_audit_events'].map((table) =>
    psql(`SELECT coalesce(string_agg(x::text, E'\\n'), '') FROM ${schema}.${table} x;`)).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// Page objects.
// ---------------------------------------------------------------------------------------------------------------

/** The Account recovery card: the nearest section or aside around the plan §0 heading id. */
export function recoveryCard(page: Page): Locator {
  return page.locator('#account-recovery-heading').locator('xpath=ancestor::*[self::section or self::aside][1]');
}

/** The Start button and the check dialog's controls, by their plan §0 labels. */
export function checkDialog(page: Page) {
  const dialog = page.getByRole('dialog', { name: recoveryCopy.dialog.title });
  const button = (name: string) => dialog.getByRole('button', { name, exact: true });
  return {
    dialog,
    start: page.getByRole('button', { name: recoveryCopy.card.start, exact: true }),
    password: dialog.getByLabel(recoveryCopy.dialog.password, { exact: true }),
    radio: (name: string) => dialog.getByRole('radio', { name: copyPattern(name) }),
    save: button(recoveryCopy.dialog.save),
    saving: button(recoveryCopy.dialog.saving),
    cancel: button(recoveryCopy.dialog.cancel),
    done: button(recoveryCopy.dialog.done),
    issuedHeading: dialog.getByText(looseCopy(recoveryCopy.dialog.issuedHeading)).first(),
    /** The shown code: plan §4.8 puts it alone in a `.secret-value` block. */
    code: dialog.getByText(codePattern),
    /** A `role="alert"` message in the dialog holding `text`. */
    alert: (text: string) => dialog.getByRole('alert').filter({ hasText: looseCopy(text) }),
  };
}

/** The `/recover-access` form controls in `main`, by their plan §0 labels. */
export function recoverForm(page: Page) {
  const main = page.getByRole('main');
  return {
    main,
    heading: main.getByRole('heading', { level: 1, name: recoveryCopy.page.title, exact: true }),
    username: main.getByLabel(recoveryCopy.page.username, { exact: true }),
    code: main.getByLabel(recoveryCopy.page.code, { exact: true }),
    password: main.getByLabel(recoveryCopy.page.newPassword, { exact: true }),
    submit: main.getByRole('button', { name: recoveryCopy.page.submit, exact: true }),
    submitting: main.getByRole('button', { name: recoveryCopy.page.submitting, exact: true }),
    codeInvalid: main.getByText(looseCopy(recoveryCopy.page.codeInvalid)),
    networkError: main.getByText(looseCopy(recoveryCopy.page.networkError)),
    success: main.getByText(looseCopy(recoveryCopy.page.success)),
    successText: main.getByText(looseCopy(recoveryCopy.page.successText)),
    signIn: main.getByRole('link', { name: recoveryCopy.page.signIn, exact: true }),
  };
}

/** Opens `/admin/users/<userId>` and waits for the Account recovery card heading. */
export async function openRecoveryCard(page: Page, userId: string): Promise<void> {
  await page.goto(`/admin/users/${userId}`);
  await expect(page.locator('#account-recovery-heading'), 'the recovery card shows').toHaveText(recoveryCopy.card.heading);
}

/**
 * Opens the card's "Previous checks" disclosure (if closed) and returns it. Use it once the card has a check: plan §4.8
 * does not say whether the empty line sits inside the disclosure, so the empty state is read from `recoveryCard`.
 */
export async function openRecoveryHistory(page: Page): Promise<Locator> {
  const summary = page.locator('summary', { hasText: recoveryCopy.card.history });
  const history = page.locator('details', { has: summary });
  if (!await history.evaluate((details) => (details as HTMLDetailsElement).open)) await summary.click();
  await expect(history, 'the recovery history is open').toHaveAttribute('open', '');
  return history;
}

/** History entries with this outcome: one per row, as each row shows its outcome text once (plan §4.8). */
export function historyOutcomes(history: Locator, outcome: RecoveryOutcome): Locator {
  return history.getByText(looseCopy(recoveryCopy.outcomes[outcome]));
}

/** Chooses the method and outcome and types the Admin password in the open check dialog; does not submit it. */
export async function fillCheckDialog(page: Page, check: {
  method: RecoveryMethod; outcome: RecoveryOutcome; password: string;
}): Promise<void> {
  const ui = checkDialog(page);
  await expect(ui.dialog, 'the check dialog is open').toBeVisible();
  await ui.radio(recoveryCopy.methods[check.method]).check();
  await ui.radio(recoveryCopy.outcomes[check.outcome]).check();
  await ui.password.fill(check.password);
}

/** Opens the check dialog from the card, fills it and presses Save check. */
export async function submitCheck(page: Page, check: { method: RecoveryMethod; outcome: RecoveryOutcome; password: string }):
  Promise<void> {
  const ui = checkDialog(page);
  await ui.start.click();
  await fillCheckDialog(page, check);
  await ui.save.click();
}

/** Waits for the issued view and returns the code it shows (never printed). */
export async function shownCode(page: Page): Promise<string> {
  const ui = checkDialog(page);
  await expect(ui.issuedHeading, 'the issued view shows').toBeVisible();
  await expect(ui.code, 'the issued code shows').toBeVisible();
  return (await ui.code.innerText()).trim();
}

/**
 * A field error (plan §4.8): the field has `aria-invalid="true"` and its `aria-describedby` names a message under it
 * that holds `text` (any text but the New password hint when `text` is left out, as client-check copy is not pinned).
 * Returns that message.
 */
export async function expectFieldError(field: Locator, text?: string): Promise<Locator> {
  const hint = copyPattern(recoveryCopy.page.passwordHint);
  const matches = (content: string) => (text === undefined
    ? /\S/.test(content) && !hint.test(content.trim()) : looseCopy(text).test(content));
  await expect(field, 'the field is marked invalid').toHaveAttribute('aria-invalid', 'true');
  if (text !== undefined) await expect(field, 'the field is described by its error').toHaveAccessibleDescription(looseCopy(text));
  const ids = ((await field.getAttribute('aria-describedby')) ?? '').split(/\s+/).filter(Boolean);
  const messages = ids.map((id) => field.page().locator(`[id="${id}"]`));
  const texts = await Promise.all(messages.map((message) => message.textContent()));
  const index = texts.findIndex((content) => matches(content ?? ''));
  expect(index >= 0, 'aria-describedby points at the error message').toBe(true);
  const [fieldBox, messageBox] = [await field.boundingBox(), await messages[index].boundingBox()];
  expect(fieldBox !== null && messageBox !== null && messageBox.y >= fieldBox.y + fieldBox.height - 1,
    'the error sits under its field').toBe(true);
  return messages[index];
}

/** A dialog-level error (plan §4.8): a visible `role="alert"` message holding `text` that no dialog field points at. */
export async function expectDialogError(page: Page, text: string): Promise<void> {
  const ui = checkDialog(page);
  const alert = ui.alert(text);
  await expect(alert, 'the dialog-level error shows').toBeVisible();
  const id = await alert.getAttribute('id');
  const linked = id !== null && await ui.dialog.locator('input').evaluateAll((inputs, alertId) => inputs.some((input) =>
    (input.getAttribute('aria-describedby') ?? '').split(/\s+/).includes(alertId)), id);
  expect(linked, 'no field is linked to the dialog-level error').toBe(false);
}

// ---------------------------------------------------------------------------------------------------------------
// Network control, from `staffRoles.spec.ts` (`holdNext`) and `addresses.spec.ts` (`loseFirstResponse`).
// ---------------------------------------------------------------------------------------------------------------

/** Chooses API requests by URL and method; CORS preflights never reach it. */
export type RequestMatch = (url: URL, method: string) => boolean;

function matching(request: Request, matches: RequestMatch): boolean {
  return request.method() !== 'OPTIONS' && matches(new URL(request.url()), request.method());
}

/**
 * Holds the next API request that `matches` until the returned function is called; the request then continues, or
 * fails as a network error when released with `fail`.
 */
export async function holdNext(page: Page, matches: RequestMatch): Promise<(fail?: boolean) => void> {
  let held = false;
  let release!: (fail: boolean) => void;
  const released = new Promise<boolean>((resolve) => { release = resolve; });
  await page.route((url) => url.href.startsWith(apiUrl), async (route) => {
    if (held || !matching(route.request(), matches)) return route.fallback();
    held = true;
    await (await released ? route.abort('failed') : route.continue());
  });
  return (fail = false) => release(fail);
}

/** A server answer the browser may not have seen; `text` can hold a code, so it is never printed. */
export type ServerAnswer = { status: number; text: string };

/**
 * Sends each API request that `matches` to the server. A `401` is passed through, so the session client can refresh
 * and resend; the first other answer is aborted in the browser as a network error and later ones are delivered.
 * Returns the server's non-`401` answers, the lost one first.
 */
export async function loseFirstResponse(page: Page, matches: RequestMatch): Promise<ServerAnswer[]> {
  const answers: ServerAnswer[] = [];
  let lost = false;
  await page.route((url) => url.href.startsWith(apiUrl), async (route) => {
    if (!matching(route.request(), matches)) return route.fallback();
    const response = await route.fetch();
    if (response.status() === 401) return route.fulfill({ response });
    const lose = !lost;
    lost = true;
    answers.push({ status: response.status(), text: await response.text() });
    if (lose) await route.abort('failed');
    else await route.fulfill({ response });
  });
  return answers;
}

// ---------------------------------------------------------------------------------------------------------------
// Recorder and browser storage.
// ---------------------------------------------------------------------------------------------------------------

/**
 * One `/api/` request the page sent (preflights left out). `query` is the request URL's search part (usually empty).
 * `status`, `requestId` (`X-Request-ID`) and `text` are the response's, null and empty while unanswered or when aborted.
 * `requestBody` is set only on the check `POST` and holds only its `commandId`.
 */
export type RecordedCall = {
  method: string;
  path: string;
  query: string;
  status: number | null;
  requestId: string | null;
  requestBody?: { commandId: string };
  text: string;
};

function commandIdOf(postData: string | null): string | undefined {
  try {
    const { commandId } = JSON.parse(postData ?? '') as { commandId?: unknown };
    return typeof commandId === 'string' ? commandId : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Records the page's `/api/` calls, every console message and its main-frame URLs into growing arrays. Call
 * `settled()` before asserting: it awaits the pending response-body reads (a read that fails leaves `text` empty).
 */
export function recordPage(page: Page): {
  calls: RecordedCall[]; console: string[]; urls: string[]; settled: () => Promise<void>;
} {
  const calls: RecordedCall[] = [];
  const messages: string[] = [];
  const urls: string[] = [];
  const entries = new Map<Request, RecordedCall>();
  const reads: Promise<void>[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS' || url.origin !== apiUrl || !url.pathname.startsWith('/api/')) return;
    const call: RecordedCall = {
      method: request.method(), path: url.pathname, query: url.search, status: null, requestId: null, text: '',
    };
    if (call.method === 'POST' && checkRoute.test(call.path)) {
      const commandId = commandIdOf(request.postData());
      if (commandId !== undefined) call.requestBody = { commandId };
    }
    entries.set(request, call);
    calls.push(call);
  });
  page.on('response', (response) => {
    const call = entries.get(response.request());
    if (!call) return;
    call.status = response.status();
    call.requestId = response.headers()['x-request-id'] ?? null;
    reads.push(response.text().then((text) => { call.text = text; }, () => { call.text = ''; }));
  });
  page.on('console', (message) => { messages.push(message.text()); });
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) urls.push(frame.url()); });
  return {
    calls,
    console: messages,
    urls,
    async settled() {
      while (reads.length > 0) await Promise.all(reads.splice(0));
    },
  };
}

/**
 * The check `POST`s in `calls` (to one User when `userId` is given). Like every status or count read from `calls`, a
 * `401` is left out: the session client refreshes and resends it (e2e plan, Recorder).
 */
export function checkPosts(calls: RecordedCall[], userId?: string): RecordedCall[] {
  return calls.filter((call) => call.method === 'POST' && call.status !== 401
    && (userId === undefined ? checkRoute.test(call.path) : call.path === recoveryPath(userId)));
}

/** The completion `POST`s in `calls`, by the same `401` rule (the public route never answers one in practice). */
export function completionPosts(calls: RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.method === 'POST' && call.path === completionPath && call.status !== 401);
}

/** The code of the newest `200` check `POST` in `calls` that issued one; never printed. */
export function lastIssuedCode(calls: RecordedCall[], userId?: string): string {
  const codes = checkPosts(calls, userId).filter((call) => call.status === 200)
    .map((call) => (JSON.parse(call.text) as CheckResult).recoveryCode).filter((code) => code !== null);
  const code = codes.at(-1) ?? '';
  expect(codePattern.test(code), 'a check POST issued a code in the display shape').toBe(true);
  return code;
}

/** The page's `localStorage` and `sessionStorage` entries and the context's cookies, as one string to scan. */
export async function storedText(page: Page): Promise<string> {
  const storage = await page.evaluate(() => [localStorage, sessionStorage].flatMap((store) =>
    Array.from({ length: store.length }, (_, index) => {
      const key = store.key(index) ?? '';
      return `${key}=${store.getItem(key) ?? ''}`;
    })));
  const cookies = (await page.context().cookies()).map(({ name, value }) => `${name}=${value}`);
  return [...storage, ...cookies].join('\n');
}
