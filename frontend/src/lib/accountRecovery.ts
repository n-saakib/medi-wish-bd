import { ApiError, apiRequest, boundedError, boundedText, endpoint, invalidResponse, isRecord, readJsonResponse,
  type ApiClientOptions } from './api';
import { isUserId } from './adminUsers';
import type { SessionClient } from './session';

export const recoveryMethods = ['VIDEO_CALL', 'IN_PERSON'] as const;
export const recoveryOutcomes = ['VERIFIED', 'NOT_VERIFIED'] as const;
export type RecoveryMethod = typeof recoveryMethods[number];
export type RecoveryOutcome = typeof recoveryOutcomes[number];
export type RecoveryEligibility = 'ELIGIBLE' | 'SELF' | 'NOT_CUSTOMER';

export type RecoveryHistoryEntry = {
  checkId: string; recordedAt: string; actorUsername: string | null;
  method: RecoveryMethod; outcome: RecoveryOutcome; completedAt: string | null;
};
export type RecoveryOverview = {
  eligibility: RecoveryEligibility; pendingCodeExpiresAt: string | null; checks: RecoveryHistoryEntry[];
};
/** One recorded check. `recoveryCode` is set only on the response that issued it; it is never stored by the client. */
export type RecoveryCheck = {
  checkId: string; recordedAt: string; method: RecoveryMethod; outcome: RecoveryOutcome; username: string;
  recoveryCode: string | null; codeExpiresAt: string | null; replayed: boolean;
};
export type RecoveryCheckInput = { commandId: string; method: RecoveryMethod; outcome: RecoveryOutcome; password: string };
export type AccountRecoveryCompletion = { username: string; recoveryCode: string; newPassword: string };

const historySize = 20;
const codeSymbols = '[0-9A-HJKMNP-TV-Z]';
const displayedCode = new RegExp(`^${codeSymbols}{4}-${codeSymbols}{4}-${codeSymbols}{4}$`);
const normalizedCode = new RegExp(`^${codeSymbols}{12}$`);

/** The code as the API accepts it: upper case without spaces or `-`, `O` read as `0` and `I`/`L` as `1`; null otherwise. */
export function normalizeRecoveryCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[ -]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return normalizedCode.test(code) ? code : null;
}

function isInstant(value: unknown): value is string {
  return boundedText(value, 64) && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
function isMethod(value: unknown): value is RecoveryMethod {
  return recoveryMethods.includes(value as RecoveryMethod);
}
function isOutcome(value: unknown): value is RecoveryOutcome {
  return recoveryOutcomes.includes(value as RecoveryOutcome);
}
function isEligibility(value: unknown): value is RecoveryEligibility {
  return value === 'ELIGIBLE' || value === 'SELF' || value === 'NOT_CUSTOMER';
}

function projectHistoryEntry(body: unknown): RecoveryHistoryEntry | undefined {
  if (!isRecord(body) || !isUserId(body.checkId) || !isInstant(body.recordedAt)
    || !(body.actorUsername === null || boundedText(body.actorUsername, 50)) || !isMethod(body.method)
    || !isOutcome(body.outcome) || !(body.completedAt === null || isInstant(body.completedAt))) return;
  return { checkId: body.checkId, recordedAt: body.recordedAt, actorUsername: body.actorUsername, method: body.method,
    outcome: body.outcome, completedAt: body.completedAt };
}

/** Keeps the eligibility, the live code's expiry and at most 20 history rows; never a code, hash or contact. */
export function projectRecoveryOverview(body: unknown): RecoveryOverview | undefined {
  if (!isRecord(body) || !isEligibility(body.eligibility)
    || !(body.pendingCodeExpiresAt === null || isInstant(body.pendingCodeExpiresAt))
    || !Array.isArray(body.checks) || body.checks.length > historySize) return;
  const checks = body.checks.map(projectHistoryEntry);
  if (checks.some((check) => !check)) return;
  return { eligibility: body.eligibility, pendingCodeExpiresAt: body.pendingCodeExpiresAt,
    checks: checks.filter((check): check is RecoveryHistoryEntry => !!check) };
}

/** A code is accepted only in the `XXXX-XXXX-XXXX` shape, with its expiry, on a confirmed check that is not a replay. */
export function projectRecoveryCheck(body: unknown): RecoveryCheck | undefined {
  if (!isRecord(body) || !isUserId(body.checkId) || !isInstant(body.recordedAt) || !isMethod(body.method)
    || !isOutcome(body.outcome) || !boundedText(body.username, 50) || typeof body.replayed !== 'boolean') return;
  const code = body.recoveryCode;
  const expiry = body.codeExpiresAt;
  const issued = typeof code === 'string' && displayedCode.test(code) && isInstant(expiry)
    && body.outcome === 'VERIFIED' && !body.replayed;
  if (!issued && (code !== null || expiry !== null)) return;
  return { checkId: body.checkId, recordedAt: body.recordedAt, method: body.method, outcome: body.outcome,
    username: body.username, recoveryCode: issued ? code : null, codeExpiresAt: issued ? expiry : null, replayed: body.replayed };
}

type AdminSession = Pick<SessionClient, 'authenticatedFetch'>;
function recoveryPath(userId: string): string {
  if (!isUserId(userId)) throw new ApiError('NOT_FOUND', 400);
  return `/api/admin/users/${userId}/account-recovery`;
}
function reader<T>(project: (body: unknown) => T | undefined) {
  return async (response: Response): Promise<T> => {
    if (response.status !== 200) throw await boundedError(response);
    const result = project(await readJsonResponse(response));
    if (!result) throw invalidResponse(response.status);
    return result;
  };
}

/** Malformed route ids never reach the API. */
export async function loadRecoveryOverview(session: AdminSession, userId: string): Promise<RecoveryOverview> {
  return session.authenticatedFetch(recoveryPath(userId), { method: 'GET' }, reader(projectRecoveryOverview));
}

/** Records one identity check with the Admin's own password; a repeated `commandId` replays without a code. */
export async function recordRecoveryCheck(session: AdminSession, userId: string, input: RecoveryCheckInput): Promise<RecoveryCheck> {
  return session.authenticatedFetch(recoveryPath(userId), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }, reader(projectRecoveryCheck));
}

/** Public completion: only `204` succeeds; the body is never read. */
export async function completeAccountRecovery(input: AccountRecoveryCompletion, options: ApiClientOptions = {}): Promise<void> {
  await apiRequest(options.fetch ?? fetch, endpoint('/api/auth/account-recovery/complete', options.baseUrl), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }, async (response) => {
    if (response.status !== 204) throw await boundedError(response);
  });
}
