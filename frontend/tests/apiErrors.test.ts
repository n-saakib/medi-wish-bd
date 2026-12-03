import { describe, expect, it, vi } from 'vitest';
import { ApiError, apiRequest, errorMessageKey, type ApiFetch } from '../src/lib/api';
import messages from '../messages/en.json';
import { stalledRoute } from './fakeApi';

describe('shared administration errors', () => {
  it.each([
    ['CURRENT_PASSWORD_INVALID', 400, 'currentPasswordInvalid', 'Enter your current password to change your email or mobile.'],
    ['IMAGE_INVALID', 400, 'imageInvalid', 'The file is not a valid JPG or PNG image within the size limits.'],
    ['IMAGE_LIMIT_REACHED', 409, 'imageLimitReached', 'This Product already has the maximum number of images.'],
    ['STORAGE_UNAVAILABLE', 503, 'storageUnavailable', 'Images cannot be saved right now. Try again shortly.'],
    ['DISCOUNT_ENDED', 409, 'discountEnded', 'This discount has ended and can no longer be changed.'],
    ['DISCOUNT_EXCEEDS_PRICE', 409, 'discountExceedsPrice', "The discount must be smaller than the product's selling price."],
    ['ADDRESS_BOOK_FULL', 409, 'addressBookFull', 'This address book is full. Remove an address to add another.'],
    ['ADDRESS_CHANGE_LIMIT_REACHED', 409, 'addressChangeLimit', "You've reached the address change limit for this week or month. You can still remove an address."],
    ['STALE_UPDATE', 409, 'staleUpdate', 'This record changed after you opened it. Reload and try again.'],
    ['ROLE_CHANGE_REFUSED', 409, 'roleChangeRefused', 'This role change is not allowed.'],
    ['ACCESS_DENIED', 403, 'accessDenied', 'You don’t have permission to do that.'],
    ['NOT_FOUND', 404, 'notFound', 'This could not be found.'],
    ['IMPORT_FILE_INVALID', 400, 'importFileInvalid', 'The file could not be read. Upload a .csv or .xlsx file made from the template.'],
    ['IMPORT_COLUMNS_INVALID', 400, 'importColumnsInvalid', "The file's columns do not match the template."],
    ['IMPORT_TOO_MANY_ROWS', 400, 'importTooManyRows', 'The file has too many rows. Import at most 1,000 rows at a time.'],
    ['IMPORT_ALREADY_APPLIED', 409, 'importAlreadyApplied', 'This file was already imported.'],
  ])('maps %s to the bounded translated copy', (code, status, key, copy) => {
    const result = errorMessageKey(new ApiError(code, status));
    expect(result).toBe(key);
    expect(messages.errors[result]).toBe(copy);
  });
});

describe('apiRequest caller cancellation', () => {
  const url = new URL('https://api.example.test/api/products/search');

  it('rejects with REQUEST_FAILED and hands the fetcher an aborted signal when the caller already cancelled', async () => {
    const caller = new AbortController();
    caller.abort();
    let seen: AbortSignal | undefined;
    const fetcher: ApiFetch = async (_input, init) => {
      seen = init.signal ?? undefined;
      throw new DOMException('aborted', 'AbortError');
    };
    await expect(apiRequest(fetcher, url, { signal: caller.signal }, async () => 'read'))
      .rejects.toMatchObject({ name: 'ApiError', code: 'REQUEST_FAILED', status: 0 });
    expect(seen?.aborted).toBe(true);
  });

  it('aborts the fetcher signal when the caller cancels during the fetch', async () => {
    const caller = new AbortController();
    let seen: AbortSignal | undefined;
    const fetcher: ApiFetch = async (_input, init) => {
      seen = init.signal ?? undefined;
      return stalledRoute(new Request(url, { signal: init.signal }));
    };
    const request = apiRequest(fetcher, url, { signal: caller.signal }, async () => 'read');
    expect(seen?.aborted).toBe(false);
    caller.abort();
    await expect(request).rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 0 });
    expect(seen?.aborted).toBe(true);
  });

  it('still times out after 10 seconds without a caller signal', async () => {
    vi.useFakeTimers();
    try {
      let seen: AbortSignal | undefined;
      const fetcher: ApiFetch = async (_input, init) => {
        seen = init.signal ?? undefined;
        return stalledRoute(new Request(url, { signal: init.signal }));
      };
      const request = apiRequest(fetcher, url, {}, async () => 'read');
      const outcome = expect(request).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
      await vi.advanceTimersByTimeAsync(9_999);
      expect(seen?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await outcome;
      expect(seen?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('removes its abort listener from the caller signal afterwards', async () => {
    const caller = new AbortController();
    const add = vi.spyOn(caller.signal, 'addEventListener');
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    await expect(apiRequest(async () => new Response('{}'), url, { signal: caller.signal }, async () => 'read'))
      .resolves.toBe('read');
    expect(add).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });
    expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1]);
  });
});
