import { expect, request, type APIRequestContext, type APIResponse } from '@playwright/test';
import { registerThroughApi, syntheticCustomer, type Customer } from './support';
import { accessTokenLifetimeMs, apiUrl, checkedTarget, grantRole, makeSuperAdmin, psql } from './testApi';

/** The four roles, lowest to highest; a User holds exactly one, with every permission of the roles below it (S6). */
type Role = 'CUSTOMER' | 'DELIVERY_PERSON' | 'MODERATOR' | 'ADMIN';

/** A role other than CUSTOMER, which an operator gives a test User with SQL. */
type StaffRole = Exclude<Role, 'CUSTOMER'>;

/** `UserSummary` of `POST /api/admin/users/search` (Ticket 08 plan §4.2). */
type UserSummary = {
  id: string;
  username: string;
  role: Role;
  superAdmin: boolean;
  createdAt: string;
};

/** One audited transition, newest first in `roleChanges`; `actorUsername` is null when the actor no longer exists. */
type RoleChange = { occurredAt: string; actorUsername: string | null; oldRole: Role; newRole: Role };

/** `UserRoles` of `GET /api/admin/users/{id}` and `PUT /api/admin/users/{id}/roles` (Ticket 08 plan §4.2). */
type UserRoles = UserSummary & {
  rolesVersion: number;
  self: boolean;
  /** The roles this caller may set for this User, lowest first; empty when the caller may not change the role. */
  assignableRoles: Role[];
  roleChanges: RoleChange[];
};

type UserPage = { items: UserSummary[]; page: number; size: number; totalItems: number };

/** The backend's `messages.properties` text for each error code the role APIs answer with. */
export const errorMessages = {
  INVALID_REQUEST: 'The request is invalid.',
  AUTHENTICATION_REQUIRED: 'Authentication is required.',
  ACCESS_DENIED: 'Access is denied.',
  TOO_MANY_ATTEMPTS: 'Too many attempts. Try again later.',
  NOT_FOUND: 'The requested resource was not found.',
  STALE_UPDATE: 'This record changed after you opened it. Reload and try again.',
  ROLE_CHANGE_REFUSED: 'This role change is not allowed.',
} as const;

export type ErrorCode = keyof typeof errorMessages;

/** Leaves some margin before the test API's 10-second access lifetime, so a token is never used as it expires. */
const refreshAfterMs = accessTokenLifetimeMs - 4_000;

type SessionBody = { accessToken: string };

type CallOptions = {
  /** The JSON body, or a raw string body sent with `headers`. */
  data?: unknown;
  headers?: Record<string, string>;
  /** A specific access token (the session's current one is not refreshed), or null to send no Authorization header. */
  token?: string | null;
};

/**
 * One API client for one User: its own cookie jar (the refresh cookie) and the latest access token. `call` refreshes
 * the token when it is near the end of its lifetime, unless a test passes an explicit `token` to observe an old one.
 */
export class ApiSession {
  private constructor(
    private readonly context: APIRequestContext,
    readonly user: Customer,
    public accessToken: string,
    public issuedAt: number,
  ) {}

  /** Signs in with the password through `POST /api/auth/login`; the status must be 200. */
  static async signIn(user: Customer): Promise<ApiSession> {
    const context = await request.newContext({ baseURL: apiUrl });
    const response = await context.post('/api/auth/login', { data: { identifier: user.username, password: user.password } });
    expect(response.status(), 'sign-in status').toBe(200);
    const body = await response.json() as SessionBody;
    return new ApiSession(context, user, body.accessToken, Date.now());
  }

  /** How long ago the current access token was issued. */
  tokenAgeMs(): number {
    return Date.now() - this.issuedAt;
  }

  /** `POST /api/auth/refresh` with the CSRF value, as the browser does; a 200 replaces the access token. */
  async refresh(): Promise<APIResponse> {
    const { csrfToken } = await (await this.context.get('/api/auth/csrf')).json() as { csrfToken: string };
    const response = await this.context.post('/api/auth/refresh', { headers: { 'X-XSRF-TOKEN': csrfToken } });
    if (response.status() === 200) this.accept(await response.json() as SessionBody);
    return response;
  }

  /** Sends one request; see `CallOptions` for the token rules. */
  async call(method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE' | 'OPTIONS', path: string, options: CallOptions = {}): Promise<APIResponse> {
    let token = options.token;
    if (token === undefined) {
      if (this.tokenAgeMs() > refreshAfterMs) expect((await this.refresh()).status(), 'refresh before a call').toBe(200);
      token = this.accessToken;
    }
    const headers = { ...(token === null ? {} : { Authorization: `Bearer ${token}` }), ...options.headers };
    return this.context.fetch(path, { method, headers, data: options.data });
  }

  async dispose(): Promise<void> {
    await this.context.dispose();
  }

  private accept(body: SessionBody): void {
    this.accessToken = body.accessToken;
    this.issuedAt = Date.now();
  }
}

/** A User and a signed-in API session. */
export type ApiActor = { user: Customer; session: ApiSession };

/** A new registered Customer, signed in through the API. */
export async function apiCustomer(api: APIRequestContext, username?: string): Promise<ApiActor> {
  const user = await registerThroughApi(api, syntheticCustomer(username));
  return { user, session: await ApiSession.signIn(user) };
}

/** A registered User whose only role becomes `role` in SQL, then signed in with the password; the role applies at once. */
export async function apiStaff(api: APIRequestContext, role: StaffRole): Promise<ApiActor> {
  const user = await registerThroughApi(api);
  grantRole(user.username, role);
  return { user, session: await ApiSession.signIn(user) };
}

/** A new Super Admin (see `makeSuperAdmin`), signed in with the password through the API. */
export async function apiSuperAdmin(api: APIRequestContext): Promise<ApiActor> {
  const user = await registerThroughApi(api);
  makeSuperAdmin(user.username);
  return { user, session: await ApiSession.signIn(user) };
}

/**
 * The User search: `POST /api/admin/users/search` with the filter (`username`, `role`, `page`, `size`) as the JSON body,
 * so a username never travels in a URL (plan §4.2). `filter` is loosely typed so tests can send invalid values.
 */
function listUsers(admin: ApiSession, filter: Record<string, unknown> = {}): Promise<APIResponse> {
  return admin.call('POST', '/api/admin/users/search', { data: filter });
}

function getUserRoles(admin: ApiSession, userId: string): Promise<APIResponse> {
  return admin.call('GET', `/api/admin/users/${userId}`);
}

/** `PUT /api/admin/users/{id}/roles` with `{ role, rolesVersion }`; `role` is a string so tests can send invalid values. */
function putRole(admin: ApiSession, userId: string, role: string, rolesVersion: number): Promise<APIResponse> {
  return admin.call('PUT', `/api/admin/users/${userId}/roles`, { data: { role, rolesVersion } });
}

/** The list entry of `username`, found with the username filter; the User must exist. */
export async function findUser(admin: ApiSession, username: string): Promise<UserSummary> {
  const response = await listUsers(admin, { username });
  expect(response.status(), 'user search status').toBe(200);
  const match = (await response.json() as UserPage).items.find((item) => item.username === username);
  expect(match, 'the searched User is listed').toBeDefined();
  return match!;
}

/** The current `UserRoles` of a User, read by an Admin; the status must be 200, and the response not cached. */
export async function readUserRoles(admin: ApiSession, userId: string): Promise<UserRoles> {
  const response = await getUserRoles(admin, userId);
  expect(response.status(), 'user roles status').toBe(200);
  expect(response.headers()['cache-control'], 'user roles caching').toBe('no-store');
  return await response.json() as UserRoles;
}

/** A 200 role change (or same-role no-op); returns the new `UserRoles`. */
export async function changeRole(admin: ApiSession, userId: string, role: Role, rolesVersion: number): Promise<UserRoles> {
  const response = await putRole(admin, userId, role, rolesVersion);
  expect(response.status(), `role change to ${role}`).toBe(200);
  return await response.json() as UserRoles;
}

/**
 * The bounded error envelope: exactly `code`, `message` and `requestId`, the backend's message for the code, the
 * request id echoed in `X-Request-ID`, and `Cache-Control: no-store`.
 */
export async function expectError(response: APIResponse, status: number, code: ErrorCode): Promise<void> {
  expect(response.status(), `status for ${code}`).toBe(status);
  const body = await response.json() as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
  expect(body).toEqual({ code, message: errorMessages[code], requestId: response.headers()['x-request-id'] });
  expect(response.headers()['cache-control']).toBe('no-store');
}

/**
 * The session's current access token and refresh cookie are both refused with 401, while the token is still inside its
 * lifetime, so the refusal is revocation, not expiry.
 */
export async function expectRevoked(session: ApiSession, rejectedRefresh?: APIResponse): Promise<void> {
  const token = session.accessToken;
  expect(session.tokenAgeMs(), 'the old token is still inside its lifetime').toBeLessThan(accessTokenLifetimeMs - 1_000);
  await expectError(await session.call('GET', '/api/user/me', { token }), 401, 'AUTHENTICATION_REQUIRED');
  if (rejectedRefresh) {
    await expectError(rejectedRefresh, 401, 'AUTHENTICATION_REQUIRED');
    expect(rejectedRefresh.headers()['set-cookie'], 'the refused refresh clears its cookie').toContain('MW_REFRESH=;');
    expect((await session.refresh()).status(), 'refresh after the cookie was cleared').toBe(204);
  } else {
    await expectError(await session.refresh(), 401, 'AUTHENTICATION_REQUIRED');
  }
}

/** The session was not revoked: `/api/user/me` answers 200, after a refresh when the token is near its expiry. */
export async function expectActive(session: ApiSession): Promise<void> {
  expect((await session.call('GET', '/api/user/me')).status(), 'the session still works').toBe(200);
}

/** Every `user_roles` row of `username`, sorted: exactly one once Ticket 08's constraint holds. */
export function storedRoles(username: string): string[] {
  const schema = checkedTarget('storedRoles', username);
  const lines = psql(`SELECT r.role FROM ${schema}.user_roles r JOIN ${schema}.users u ON u.id = r.user_id`
    + ` WHERE u.username = '${username}' ORDER BY r.role;`);
  return lines === '' ? [] : lines.split(/\r?\n/);
}
