import { randomBytes, randomInt } from 'node:crypto';
import { expect, type APIRequestContext, type APIResponse, type Locator, type Page } from '@playwright/test';
import { signIn, syntheticCustomer, type Customer } from './support';
import { accessTokenLifetimeMs, apiUrl, checkedTarget, psql } from './testApi';

/** Ticket 11 contract strings (plan §4.2 and §10); the API's and the page's copy must match them exactly. */
export const copy = {
  staleApi: 'This record changed after you opened it. Reload and try again.',
  closingApi: 'This account is closing, so it can\'t be changed.',
  staleUpdate: 'This record changed after you opened it. Reload and try again.',
  accountClosing: 'Your account is closing.',
  duplicateUser: 'The username, mobile number or email is already in use.',
  checkDetails: 'Check your details and try again.',
  profileSaved: 'Profile saved.',
  fullNameInvalid: 'Enter a name of up to 100 characters.',
  emailInvalid: 'Enter a valid email address, or leave it empty.',
  dateOfBirthInvalid: 'Enter a date from 1 January 1900 to today.',
  currentPasswordRequired: 'Enter your current password to change your email or mobile.',
  currentPasswordApi: 'Enter your current password to change your email or mobile number.',
  tooManyAttempts: 'Too many attempts. Try again later.',
} as const;

/** The profile resource's route; it carries no User id. */
export const profilePath = '/api/user/me/profile';

/** The `Profile` body of plan §4.2. */
export type Profile = {
  username: string;
  fullName: string | null;
  mobile: string;
  email: string | null;
  dateOfBirth: string | null;
  accountState: 'ACTIVE' | 'CLOSURE_REQUESTED';
  version: number;
};

/** Exactly these keys, sorted: nothing else may leak through the profile resource. */
export const profileKeys = ['accountState', 'dateOfBirth', 'email', 'fullName', 'mobile', 'username', 'version'];

/**
 * The tables a profile edit may write (plan T6 R1): the User, the other sessions a contact change ends, the current-
 * password attempt limit and the security audit; every other table must keep its fingerprint.
 */
export const profileWritableTables = ['users', 'user_sessions', 'user_session_refresh_tokens',
  'current_password_attempt_limits', 'security_audit_events', 'databasechangelog', 'databasechangeloglock'] as const;

/** A synthetic mobile in the registration format (exactly 11 digits, P12), unique to one test run. */
export function syntheticMobile(): string {
  return `018${randomInt(10_000_000, 100_000_000)}`;
}

/** A synthetic full name that is easy to find in a log or URL. */
export function syntheticFullName(): string {
  return `Profile Tester ${randomBytes(4).toString('hex')}`;
}

/** The calendar date in Asia/Dhaka `days` after today, as `yyyy-MM-dd` (Dhaka has no daylight saving time). */
export function dhakaDate(days = 0, from = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(from + days * 86_400_000));
}

/** Waits past Dhaka midnight when it is less than 20 seconds away, so a "today" and "tomorrow" pair stays valid. */
export async function awayFromDhakaMidnight(page?: Page): Promise<void> {
  const dhakaSeconds = (Math.floor(Date.now() / 1000) + 6 * 3600) % 86_400;
  const untilMidnight = 86_400 - dhakaSeconds;
  if (untilMidnight < 20) {
    const wait = (untilMidnight + 2) * 1000;
    if (page) await page.waitForTimeout(wait);
    else await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** Registers a synthetic Customer through the API, as the shortest way to an existing User. */
export async function registerByApi(api: APIRequestContext, customer: Customer = syntheticCustomer()): Promise<Customer> {
  const { username, mobile, email, password } = customer;
  expect((await api.post(`${apiUrl}/api/auth/register`, { data: { username, mobile, email, password } })).status())
    .toBe(201);
  return customer;
}

/** Signs in through the API; the caller checks the answer. */
export function signInByApi(api: APIRequestContext, identifier: string, password: string): Promise<APIResponse> {
  return api.post(`${apiUrl}/api/auth/login`, { data: { identifier, password } });
}

/**
 * The profile route for one User over the API, with a Bearer token renewed once the 10-second test access token is
 * more than half spent. A password User signs in again. A session client renews through `POST /api/auth/refresh`,
 * which rotates the refresh token of the same session, so the session is never replaced. Concurrent calls share one
 * renewal, because a replayed refresh cookie revokes the session.
 */
export class ProfileApi {
  private token: string | null = null;
  private issuedAt = 0;
  private renewal: Promise<void> | null = null;

  private constructor(
    readonly api: APIRequestContext,
    readonly user: Customer,
    private readonly refreshes: boolean,
  ) {}

  /** Registers a new synthetic Customer (or `customer`) and returns their client. */
  static async register(api: APIRequestContext, customer?: Customer): Promise<ProfileApi> {
    return new ProfileApi(api, await registerByApi(api, customer), false);
  }

  /** A client for an existing password User. */
  static forUser(api: APIRequestContext, customer: Customer): ProfileApi {
    return new ProfileApi(api, customer, false);
  }

  /**
   * A client on an existing session. `api` must be this User's own request context, holding the session's refresh
   * cookie (the cookie is per context), and `session` its latest answer.
   */
  static onSession(api: APIRequestContext, customer: Customer, session: { accessToken: string }): ProfileApi {
    const client = new ProfileApi(api, customer, true);
    client.remember(session.accessToken, Date.now());
    return client;
  }

  private remember(token: string, issuedAt: number): void {
    this.token = token;
    this.issuedAt = issuedAt;
  }

  private async renew(): Promise<void> {
    const started = Date.now();
    if (!this.refreshes) {
      const response = await signInByApi(this.api, this.user.username, this.user.password);
      expect(response.status()).toBe(200);
      this.remember(((await response.json()) as { accessToken: string }).accessToken, started);
      return;
    }
    const csrf = await this.api.get(`${apiUrl}/api/auth/csrf`);
    expect(csrf.status()).toBe(200);
    const { csrfToken } = await csrf.json() as { csrfToken: string };
    const refreshed = await this.api.post(`${apiUrl}/api/auth/refresh`, { headers: { 'X-XSRF-TOKEN': csrfToken } });
    expect(refreshed.status(), 'the session refresh').toBe(200);
    const session = await refreshed.json() as { accessToken: string; user: { username: string } };
    expect(session.user.username).toBe(this.user.username);
    this.remember(session.accessToken, started);
  }

  async bearer(): Promise<string> {
    if (!this.token || Date.now() - this.issuedAt > accessTokenLifetimeMs / 2) {
      this.renewal ??= this.renew().finally(() => { this.renewal = null; });
      await this.renewal;
    }
    return this.token!;
  }

  async headers(extra: Record<string, string> = {}): Promise<Record<string, string>> {
    return { Authorization: `Bearer ${await this.bearer()}`, ...extra };
  }

  async get(path = profilePath): Promise<APIResponse> {
    return this.api.get(`${apiUrl}${path}`, { headers: await this.headers() });
  }

  /** `PUT /api/user/me/profile`; an object is sent as JSON, a string as the raw body with `contentType`. */
  async put(body: unknown, contentType = 'application/json'): Promise<APIResponse> {
    return this.api.put(`${apiUrl}${profilePath}`, {
      headers: await this.headers({ 'Content-Type': contentType }),
      data: typeof body === 'string' ? body : JSON.stringify(body),
    });
  }

  /** The current profile, checked to be a complete `Profile` answered `200` with `no-store`. */
  async profile(): Promise<Profile> {
    return expectProfile(await this.get(), 200);
  }

  /**
   * Saves the editable fields at the current version and returns the saved profile. An email or mobile change sends
   * the User's password as `currentPassword` unless `edit` sets it.
   */
  async save(edit: Partial<Pick<Profile, 'fullName' | 'email' | 'mobile' | 'dateOfBirth'>> & { currentPassword?: string }):
    Promise<Profile> {
    const current = await this.profile();
    const body = { fullName: current.fullName, email: current.email, mobile: current.mobile, dateOfBirth: current.dateOfBirth,
      version: current.version, ...edit };
    if (!Object.hasOwn(edit, 'currentPassword') && contactChanged(body, current)) {
      Object.assign(body, { currentPassword: this.user.password });
    }
    return expectProfile(await this.put(body), 200);
  }
}

/** Whether an edit body changes the saved email or mobile, as the API compares them (trimmed, email lower-cased). */
export function contactChanged(body: { email?: string | null; mobile?: string | null },
  saved: Pick<Profile, 'email' | 'mobile'>): boolean {
  const email = body.email?.trim().toLowerCase() || null;
  return email !== saved.email || (typeof body.mobile === 'string' && body.mobile.trim() !== saved.mobile);
}

/** Asserts `no-store` on a profile-route response (Spring may add other directives). */
export function expectNoStore(response: APIResponse): void {
  expect(response.headers()['cache-control'] ?? '').toMatch(/(^|[\s,])no-store($|[\s,])/);
}

/** Asserts a `Profile` body with exactly the contract keys, the status and `no-store`, and returns it. */
export async function expectProfile(response: APIResponse, status: 200): Promise<Profile> {
  expect(response.status(), await response.text()).toBe(status);
  expectNoStore(response);
  const body = await response.json() as Profile;
  expect(Object.keys(body).sort()).toEqual(profileKeys);
  expect(['ACTIVE', 'CLOSURE_REQUESTED']).toContain(body.accountState);
  expect(Number.isInteger(body.version) && body.version >= 0).toBe(true);
  return body;
}

/**
 * Asserts the bounded error envelope (`code`, `message`, `requestId` and nothing else) with `no-store`, and a
 * non-empty `requestId` equal to the `X-Request-ID` header, and returns it.
 */
export async function expectError(response: APIResponse, status: number, code: string, message?: string):
  Promise<{ code: string; message: string; requestId: string }> {
  expect(response.status(), await response.text()).toBe(status);
  expectNoStore(response);
  const body = await response.json() as { code: string; message: string; requestId: string };
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(body.code).toBe(code);
  if (message !== undefined) expect(body.message).toBe(message);
  expect(typeof body.requestId === 'string' && body.requestId.trim().length > 0, 'requestId is non-empty').toBe(true);
  expect(body.requestId).toBe(response.headers()['x-request-id']);
  return body;
}

/** `length` random ASCII digits starting `01`, for mobile format checks (P12: exactly 11 digits). */
export function syntheticDigits(length: number): string {
  return `01${Array.from({ length: length - 2 }, () => randomInt(0, 10)).join('')}`;
}

/** Signs in through the form, waits for `/account`, then opens the profile page and waits for its form. */
export async function openProfile(page: Page, customer: Customer): Promise<void> {
  await signIn(page, customer.username, customer.password);
  await expect(page).toHaveURL('/account');
  await page.goto('/account/profile');
  await expect(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible();
  await expect(page.getByLabel('Full name')).toBeVisible();
}

/** One call a page made to the profile route, as the API answered it. */
export type ProfileCall = { method: string; path: string; status: number; body: string | null };

/**
 * Records the page's calls to the profile routes (CORS preflights left out). A `401` answered to an expired access
 * token is left out too, because the session client refreshes and retries it once; each entry is one real attempt.
 */
export function recordProfileCalls(page: Page): ProfileCall[] {
  const calls: ProfileCall[] = [];
  page.on('response', (response) => {
    const request = response.request();
    const { pathname } = new URL(response.url());
    if (request.method() === 'OPTIONS' || response.status() === 401) return;
    if (!response.url().startsWith(apiUrl) || pathname !== profilePath) return;
    calls.push({ method: request.method(), path: pathname, status: response.status(), body: request.postData() });
  });
  return calls;
}

/**
 * Records every request the page sends to the profile routes, whatever the answer (CORS preflights left out), as
 * `METHOD path`. Unlike `recordProfileCalls`, it keeps a request answered `401` and one that never got an answer.
 */
export function recordProfileRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === 'OPTIONS') return;
    if (!request.url().startsWith(apiUrl) || pathname !== profilePath) return;
    requests.push(`${request.method()} ${pathname}`);
  });
  return requests;
}

/** Decodes URL text, reading `+` as a space; a malformed escape leaves the text as it is. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

/** A URL as text to scan: the URL, the whole URL decoded, and its decoded path, query names and values, and fragment. */
export function urlScanText(url: string): string {
  const parts = [url, decoded(url)];
  try {
    const parsed = new URL(url);
    parts.push(decoded(parsed.pathname), decoded(parsed.hash));
    for (const [name, value] of parsed.searchParams) parts.push(name, value);
  } catch {
    // Not an absolute URL: the raw and decoded text are scanned.
  }
  return parts.join('\n');
}

/** A private value as typed, percent-encoded (`encodeURIComponent`) and form-encoded (`+` for a space). */
export function encodedForms(value: string): string[] {
  const percent = encodeURIComponent(value);
  return [...new Set([value, percent, percent.replace(/%20/g, '+')])];
}

/** A User's account state; Ticket 11 has no route that sets it, and Tickets 46/47 own the transitions. */
export type AccountState = 'ACTIVE' | 'CLOSURE_REQUESTED';

/** Sets `users.account_state` for a synthetic User, as the closure tickets will; tests use it to close an account. */
export function setAccountState(username: string, state: AccountState): void {
  const schema = checkedTarget('setAccountState', username);
  const set = psql(`UPDATE ${schema}.users SET account_state = '${state}' WHERE username = '${username}'`
    + ' RETURNING account_state;');
  if (set !== state) throw new Error(`No User ${username} to set ${state} on`);
}

/** A User's profile columns, as the database holds them. */
export type StoredProfile = {
  id: string;
  username: string;
  fullName: string | null;
  email: string | null;
  dateOfBirth: string | null;
  mobile: string;
  profileVersion: number;
  accountState: AccountState;
};

/** Reads a synthetic User's stored profile straight from the database. */
export function storedProfile(username: string): StoredProfile {
  const schema = checkedTarget('storedProfile', username);
  const row = psql(`SELECT json_build_object('id', u.id, 'username', u.username, 'fullName', u.full_name,`
    + ` 'email', u.email, 'dateOfBirth', u.date_of_birth::text, 'mobile', u.mobile,`
    + ` 'profileVersion', u.profile_version, 'accountState', u.account_state)`
    + ` FROM ${schema}.users u WHERE u.username = '${username}';`);
  if (!row) throw new Error(`No User ${username} to read`);
  return JSON.parse(row) as StoredProfile;
}

// ---------------------------------------------------------------------------------------------------------------
// Layout and keyboard checks for the profile page (moved here from the removed Ticket 05 recovery helpers).
// ---------------------------------------------------------------------------------------------------------------

/** No horizontal scroll, a label on every input, and targets of at least 44 px in the page and the open dialog. */
export async function expectLayout(page: Page, scope: Locator): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const dialogHorizontal = await scope.evaluate((element) => {
    if (element.tagName !== 'DIALOG') return null;
    const bounds = element.getBoundingClientRect();
    return { overflow: element.scrollWidth - element.clientWidth, left: bounds.left, right: bounds.right,
      viewportWidth: window.innerWidth };
  });
  if (dialogHorizontal) {
    expect(dialogHorizontal.overflow, 'dialog content fits without sideways scrolling').toBe(0);
    expect(dialogHorizontal.left, 'dialog starts inside the viewport').toBeGreaterThanOrEqual(0);
    expect(dialogHorizontal.right, 'dialog ends inside the viewport').toBeLessThanOrEqual(dialogHorizontal.viewportWidth);
  }
  expect(await scope.locator('input').evaluateAll((inputs) =>
    inputs.filter((input) => (input as HTMLInputElement).labels?.length === 0).length)).toBe(0);
  const small = await scope.locator('button, input, a[href]').evaluateAll((elements) => elements
    .map((element, index) => ({ element, position: index + 1 }))
    .filter(({ element }) => element.getClientRects().length > 0)
    .filter(({ element }) => {
      const { width, height } = element.getBoundingClientRect();
      return height < 44 || width < 44;
    })
    .map(({ element, position }) => ({ tag: element.tagName.toLowerCase(), position })));
  expect(small).toEqual([]);
}

/** The amber `--accent` colour as the browser computes it. */
export function accentColour(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--accent)';
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
}

/**
 * From a freshly loaded page, Tab visits every visible, enabled control in page order (a date input's segments count
 * once), and each shows the amber focus ring.
 */
export async function expectKeyboardOrder(page: Page): Promise<void> {
  const accent = await accentColour(page);
  const selector = 'a[href]:not([tabindex="-1"]), button:not([disabled]), input:not([disabled])';
  const expected = await page.locator(selector).evaluateAll((elements) =>
    elements.filter((element) => element.getClientRects().length > 0).length);
  const visited: { position: number; ring: boolean }[] = [];
  for (let press = 0; press < expected * 4 + 5 && visited.length < expected; press += 1) {
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(({ colour, selector }) => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      const controls = Array.from(document.querySelectorAll(selector))
        .filter((control) => control.getClientRects().length > 0);
      const style = getComputedStyle(element);
      return {
        position: controls.indexOf(element) + 1,
        ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 && style.outlineColor === colour,
      };
    }, { colour: accent, selector });
    if (focused && visited.at(-1)?.position !== focused.position) visited.push(focused);
  }
  expect(visited).toEqual(Array.from({ length: expected }, (_, index) => ({ position: index + 1, ring: true })));
}
