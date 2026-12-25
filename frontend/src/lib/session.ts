import {
  ApiError,
  apiRequest,
  boundedError,
  boundedText,
  endpoint,
  invalidResponse,
  isRecord,
  readJsonResponse,
  requestFailure,
  type ApiClientOptions,
  type ResponseReader,
} from './api';

/** The account roles the API names in a session's `user.role`. */
export const userRoles = ['CUSTOMER', 'DELIVERY_PERSON', 'MODERATOR', 'ADMIN'] as const;
export type UserRole = typeof userRoles[number];

export type SessionUser = {
  username: string;
  mobile: string;
  email: string | null;
  role: UserRole;
};

/** Whether `role` may use the staff area: Moderators and Admins (the API's role hierarchy). */
export function isStaffRole(role: UserRole): boolean {
  return role === 'MODERATOR' || role === 'ADMIN';
}

/**
 * Whether `role` may open the delivery area (Ticket 40 D21): DeliveryPerson and every higher role (the API's role
 * hierarchy, TESTING line 32). Only a DeliveryPerson is ever assigned work there (OD1).
 */
export function isDeliveryRole(role: UserRole): boolean {
  return role !== 'CUSTOMER';
}

/** A signed-in session; `staff` is true when its role may use the staff area. */
export type SessionResponse = {
  accessToken: string;
  user: SessionUser;
  staff: boolean;
};

export type RestoredSession = {
  user: SessionUser;
  staff: boolean;
};

export type SessionClient = {
  /** Signs in with the password; `staff` follows the returned user's role. */
  signIn(identifier: string, password: string): Promise<SessionResponse>;
  /**
   * The profile and staff access when the refresh cookie is accepted, `null` when there is none; a rejected cookie
   * throws a 401 `ApiError`.
   */
  restoreSession(): Promise<RestoredSession | null>;
  authenticatedFetch<T>(path: string, init: RequestInit, readResponse: ResponseReader<T>): Promise<T>;
  /** Ends the in-memory session at once, then asks the API to revoke the refresh cookie. */
  signOut(): Promise<void>;
  /** A fresh double-submit CSRF token (`GET /api/auth/csrf`) for a cookie-bound command, such as guest checkout. */
  csrfToken(): Promise<string>;
};

const maxTokenLength = 4096;
const maxCsrfTokenLength = 512;
const maxUsernameLength = 50;
const maxMobileLength = 30;
const maxEmailLength = 320;
const cookieMutationLockName = 'medi-wish:auth-cookie-mutation';

let tabCookieMutations: Promise<unknown> = Promise.resolve();

/**
 * Shares an exclusive same-origin lock across credentialed refresh-cookie mutations. Web Locks exist only in a
 * secure context (HTTPS or loopback); without them, such as over plain HTTP at a LAN address, the mutations are
 * serialized within this tab only.
 */
function withCookieMutationLock<T>(operation: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(cookieMutationLockName, { mode: 'exclusive' }, operation);
  const result = tabCookieMutations.then(operation);
  tabCookieMutations = result.catch(() => undefined);
  return result;
}

export function projectSessionUser(body: unknown): SessionUser | undefined {
  if (!isRecord(body)
      || !boundedText(body.username, maxUsernameLength)
      || !boundedText(body.mobile, maxMobileLength)
      || (body.email !== null && !boundedText(body.email, maxEmailLength))
      || !userRoles.includes(body.role as UserRole)) {
    return undefined;
  }
  return { username: body.username, mobile: body.mobile, email: body.email, role: body.role as UserRole };
}

type IssuedSession = Omit<SessionResponse, 'staff'>;

/** A missing or unknown role makes the whole session malformed, so sign-in and restore fail as an invalid response. */
function projectSession(body: unknown): IssuedSession | undefined {
  if (!isRecord(body) || !boundedText(body.accessToken, maxTokenLength)) return undefined;
  const user = projectSessionUser(body.user);
  return user && { accessToken: body.accessToken, user };
}

function withStaffAccess(session: IssuedSession): SessionResponse {
  return { ...session, staff: isStaffRole(session.user.role) };
}

async function parseSession(response: Response): Promise<IssuedSession> {
  if (!response.ok) throw await boundedError(response);
  const session = projectSession(await readJsonResponse(response));
  if (!session) throw invalidResponse(response.status);
  return session;
}

function authenticationRequired(): ApiError {
  return new ApiError('AUTHENTICATION_REQUIRED', 401);
}

export function createSessionClient(options: ApiClientOptions = {}): SessionClient {
  const fetcher = options.fetch ?? fetch;
  const apiOrigin = endpoint('/', options.baseUrl).origin;
  let accessToken: string | null = null;
  let refreshPromise: Promise<IssuedSession | null> | undefined;
  let sessionEpoch = 0;
  let cookieMutationEpoch = 0;

  function send<T>(path: string, init: RequestInit, readResponse: ResponseReader<T>): Promise<T> {
    return apiRequest(fetcher, endpoint(path, options.baseUrl), init, readResponse);
  }

  function bootstrapCsrf(): Promise<string> {
    return send('/api/auth/csrf', { method: 'GET', credentials: 'include' }, async (response) => {
      if (!response.ok) throw await boundedError(response);
      const body = await readJsonResponse(response);
      if (!isRecord(body) || !boundedText(body.csrfToken, maxCsrfTokenLength)) throw invalidResponse(response.status);
      return body.csrfToken;
    });
  }

  function requireCurrentCookieMutation(epoch: number): void {
    if (epoch !== cookieMutationEpoch) throw authenticationRequired();
  }

  /** Forgets the access token and makes results of requests that used it stale. */
  function dropAccessToken(): void {
    if (accessToken === null) return;
    accessToken = null;
    sessionEpoch += 1;
  }

  async function performRefresh(epoch: number): Promise<IssuedSession | null> {
    requireCurrentCookieMutation(epoch);
    const csrfToken = await bootstrapCsrf();
    requireCurrentCookieMutation(epoch);
    const session = await send('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-XSRF-TOKEN': csrfToken },
    }, async (response) => response.status === 204 ? null : parseSession(response));
    requireCurrentCookieMutation(epoch);
    if (session) accessToken = session.accessToken;
    else dropAccessToken();
    return session;
  }

  function refreshSession(): Promise<IssuedSession | null> {
    if (refreshPromise) return refreshPromise;
    const mutationEpoch = cookieMutationEpoch;
    const flight = withCookieMutationLock(() => performRefresh(mutationEpoch))
      .catch((reason: unknown) => {
        dropAccessToken();
        throw reason;
      })
      .finally(() => {
        if (refreshPromise === flight) refreshPromise = undefined;
      });
    refreshPromise = flight;
    return flight;
  }

  async function signIn(identifier: string, password: string): Promise<SessionResponse> {
    const mutationEpoch = cookieMutationEpoch;
    const session = await withCookieMutationLock(async () => {
      requireCurrentCookieMutation(mutationEpoch);
      const issued = await send('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      }, parseSession);
      requireCurrentCookieMutation(mutationEpoch);
      sessionEpoch += 1;
      accessToken = issued.accessToken;
      return issued;
    });
    return withStaffAccess(session);
  }

  async function restoreSession(): Promise<RestoredSession | null> {
    const session = await refreshSession();
    if (!session) return null;
    const { user, staff } = withStaffAccess(session);
    return { user, staff };
  }

  /**
   * Sends a Bearer request to the API origin. Without an access token it refreshes first; a 401 is refreshed and
   * retried once, and a 401 after that single refresh ends the in-memory session.
   */
  async function authenticatedFetch<T>(path: string, init: RequestInit, readResponse: ResponseReader<T>): Promise<T> {
    const url = endpoint(path, options.baseUrl);
    if (url.origin !== apiOrigin) throw requestFailure();
    const requestEpoch = sessionEpoch;
    let refreshed = accessToken === null;
    if (refreshed) await refreshSession();
    for (;;) {
      const token = accessToken;
      if (sessionEpoch !== requestEpoch || token === null) throw authenticationRequired();
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      const result = await apiRequest(fetcher, url, { ...init, headers }, async (response) => {
        if (response.status !== 401) return { value: await readResponse(response) };
        // Close the unread body, or the browser keeps the request open. Never wait for the close or fail on it.
        void response.body?.cancel().catch(() => undefined);
        return undefined;
      });
      if (sessionEpoch !== requestEpoch) throw authenticationRequired();
      if (result) return result.value;
      if (refreshed) {
        if (accessToken === token) dropAccessToken();
        throw authenticationRequired();
      }
      refreshed = true;
      await refreshSession();
    }
  }

  async function signOut(): Promise<void> {
    // Results of pending requests, refreshes and sign-ins become stale, so none can revive the session.
    sessionEpoch += 1;
    cookieMutationEpoch += 1;
    accessToken = null;
    refreshPromise = undefined;
    await withCookieMutationLock(async () => {
      const csrfToken = await bootstrapCsrf();
      await send('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-XSRF-TOKEN': csrfToken },
      }, async (response) => {
        if (!response.ok) throw await boundedError(response);
      });
    });
  }

  return { signIn, restoreSession, authenticatedFetch, signOut, csrfToken: bootstrapCsrf };
}

export const { signIn, restoreSession, authenticatedFetch, signOut, csrfToken } = createSessionClient();
