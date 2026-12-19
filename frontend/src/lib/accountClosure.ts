import { boundedError, invalidResponse, isRecord, readJsonResponse } from './api';
import type { SessionClient } from './session';

/**
 * The signed-in Customer's account closure request (Ticket 46): `GET` reads the progress and `POST` requests closure
 * with the current password, both under `/api/user/me/closure`. Both answer the same three-key view. Requests go
 * through the session's `authenticatedFetch` (Bearer token, one refresh and retry on `401`). Ticket 47: a request with
 * nothing open completes the closure at once and answers `CLOSED`.
 */
export type ClosureState = 'ACTIVE' | 'CLOSURE_REQUESTED' | 'CLOSED';
export type ClosureView = { state: ClosureState; requestedAt: string | null; openItems: number };

type AuthenticatedSession = Pick<SessionClient, 'authenticatedFetch'>;
const closurePath = '/api/user/me/closure';
const instantPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

/** The view when its keys are exactly `state`, `requestedAt` and `openItems` with bounded values. */
export function projectClosure(body: unknown): ClosureView | undefined {
  if (!isRecord(body) || Object.keys(body).sort().join() !== 'openItems,requestedAt,state') return undefined;
  const { state, requestedAt, openItems } = body;
  if ((state !== 'ACTIVE' && state !== 'CLOSURE_REQUESTED' && state !== 'CLOSED')
    || !(requestedAt === null || (typeof requestedAt === 'string' && instantPattern.test(requestedAt)))
    || typeof openItems !== 'number' || !Number.isSafeInteger(openItems) || openItems < 0) return undefined;
  return { state, requestedAt, openItems };
}

async function readClosure(response: Response): Promise<ClosureView> {
  if (response.status !== 200) throw await boundedError(response);
  const view = projectClosure(await readJsonResponse(response));
  if (!view) throw invalidResponse(response.status);
  return view;
}

export function loadClosure(session: AuthenticatedSession): Promise<ClosureView> {
  return session.authenticatedFetch(closurePath, { method: 'GET' }, readClosure);
}

/** Sends exactly `{ currentPassword }`, untrimmed. A repeated request on a closing account is `409 ACCOUNT_CLOSING`. */
export function requestClosure(session: AuthenticatedSession, currentPassword: string): Promise<ClosureView> {
  return session.authenticatedFetch(closurePath, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword }),
  }, readClosure);
}
