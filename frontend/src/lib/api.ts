export type ApiFetch = (input: URL, init: RequestInit) => Promise<Response>;

export type ResponseReader<T> = (response: Response) => Promise<T>;

/** Where a client sends its requests; tests inject both. */
export type ApiClientOptions = {
  baseUrl?: string;
  fetch?: ApiFetch;
};

/** A bounded API failure: the API's error code, or a client code, and the HTTP status (0 when no response arrived). */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super();
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

const apiBaseUrl = process.env.NEXT_PUBLIC_MEDI_WISH_API_URL ?? 'http://127.0.0.1:8080';
/** The default time one `apiRequest` may take, from sending the request to reading the whole response. */
export const operationTimeoutMs = 10_000;
const maxJsonResponseBytes = 16 * 1024;
const maxErrorCodeLength = 64;

export type ErrorMessageKey = 'authenticationFailed' | 'duplicateUser' | 'tooManyAttempts' | 'invalidResponse' | 'genericError'
  | 'staleUpdate' | 'roleChangeRefused' | 'accessDenied' | 'notFound' | 'accountClosing' | 'checkDetails'
  | 'priceRequired' | 'categoryNameTaken' | 'imageInvalid' | 'imageLimitReached' | 'storageUnavailable'
  | 'discountEnded' | 'discountExceedsPrice' | 'addressBookFull' | 'addressChangeLimit' | 'currentPasswordInvalid'
  | 'importFileInvalid' | 'importColumnsInvalid' | 'importTooManyRows' | 'importAlreadyApplied';

/** The `errors` message key for a failure. Codes the UI does not tell apart share the generic message. */
export function errorMessageKey(reason: unknown): ErrorMessageKey {
  switch (reason instanceof ApiError ? reason.code : undefined) {
    case 'CURRENT_PASSWORD_INVALID': return 'currentPasswordInvalid';
    case 'IMAGE_INVALID':
      return 'imageInvalid';
    case 'IMAGE_LIMIT_REACHED':
      return 'imageLimitReached';
    case 'STORAGE_UNAVAILABLE':
      return 'storageUnavailable';
    case 'STALE_UPDATE':
      return 'staleUpdate';
    case 'ROLE_CHANGE_REFUSED':
      return 'roleChangeRefused';
    case 'ACCESS_DENIED':
      return 'accessDenied';
    case 'NOT_FOUND':
      return 'notFound';
    case 'AUTHENTICATION_FAILED':
      return 'authenticationFailed';
    case 'DUPLICATE_USER':
      return 'duplicateUser';
    case 'ACCOUNT_CLOSING':
      return 'accountClosing';
    case 'INVALID_REQUEST':
      return 'checkDetails';
    case 'TOO_MANY_ATTEMPTS':
      return 'tooManyAttempts';
    case 'INVALID_RESPONSE':
      return 'invalidResponse';
    case 'PRICE_REQUIRED':
      return 'priceRequired';
    case 'ADDRESS_BOOK_FULL':
      return 'addressBookFull';
    case 'ADDRESS_CHANGE_LIMIT_REACHED':
      return 'addressChangeLimit';
    case 'CATEGORY_NAME_TAKEN':
      return 'categoryNameTaken';
    case 'DISCOUNT_ENDED': return 'discountEnded';
    case 'DISCOUNT_EXCEEDS_PRICE': return 'discountExceedsPrice';
    case 'IMPORT_FILE_INVALID': return 'importFileInvalid';
    case 'IMPORT_COLUMNS_INVALID': return 'importColumnsInvalid';
    case 'IMPORT_TOO_MANY_ROWS': return 'importTooManyRows';
    case 'IMPORT_ALREADY_APPLIED': return 'importAlreadyApplied';
    default:
      return 'genericError';
  }
}

export function endpoint(path: string, baseUrl = apiBaseUrl): URL {
  return new URL(path, baseUrl);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function boundedText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength;
}

export function requestFailure(): ApiError {
  return new ApiError('REQUEST_FAILED', 0);
}

export function invalidResponse(status: number): ApiError {
  return new ApiError('INVALID_RESPONSE', status);
}

/** Reads bounded JSON, whatever `Content-Length` claims. */
export async function readJsonResponse(response: Response, maxBytes = maxJsonResponseBytes): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw invalidResponse(response.status);

  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw invalidResponse(response.status);
      }
      chunks.push(value);
    }
  } catch (reason) {
    if (reason instanceof ApiError) throw reason;
    throw requestFailure();
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalidResponse(response.status);
  }
}

/** Keeps only the error code and status of a failed response; the API's `message` text is never read. */
export async function boundedError(response: Response): Promise<ApiError> {
  let code = 'REQUEST_FAILED';
  try {
    const body = await readJsonResponse(response);
    if (isRecord(body) && boundedText(body.code, maxErrorCodeLength)) code = body.code;
  } catch (reason) {
    if (reason instanceof ApiError && reason.code !== 'INVALID_RESPONSE') throw reason;
  }
  return new ApiError(code, response.status);
}

/**
 * How Next's server fetch may keep a response: `'no-store'` (the default, never kept) or `{ revalidate }`, which opts this
 * one GET into Next's server data cache for at most that many seconds. The cached form sends `next.revalidate` and no
 * `cache` option, because Next ignores both, and silently stores nothing, when `no-store` and `revalidate` are combined.
 */
export type ApiCache = 'no-store' | { revalidate: number };

export type ApiRequestOptions = {
  cache?: ApiCache;
  /** The operation timeout for this call; defaults to 10 s. */
  timeoutMs?: number;
};

/**
 * Sends one API request and reads its response, both within one operation timeout. The request is uncached unless
 * `options.cache` opts it into Next's server data cache. A caller's `init.signal` also cancels it; a cancelled request
 * rejects with `requestFailure()`.
 */
export async function apiRequest<T>(
  fetcher: ApiFetch,
  url: URL,
  init: RequestInit,
  readResponse: ResponseReader<T>,
  options: ApiRequestOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const caller = init.signal ?? null;
  const cancel = () => controller.abort();
  if (caller?.aborted) controller.abort();
  else caller?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, options.timeoutMs ?? operationTimeoutMs);
  const caching = options.cache ?? 'no-store';
  const requestInit: RequestInit = { ...init, redirect: 'error', signal: controller.signal };
  delete requestInit.cache;
  delete requestInit.next;
  if (caching === 'no-store') requestInit.cache = 'no-store';
  else requestInit.next = { revalidate: caching.revalidate };
  try {
    let response: Response;
    try {
      response = await fetcher(url, requestInit);
    } catch {
      throw requestFailure();
    }
    return await readResponse(response);
  } finally {
    clearTimeout(timeout);
    caller?.removeEventListener('abort', cancel);
  }
}
