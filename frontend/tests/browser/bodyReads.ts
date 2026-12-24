import { test, type Page, type Request } from '@playwright/test';

/** How long `settled()` still waits for a body whose page has moved on. A complete body arrives at once. */
const leftBehindMs = 5_000;

/**
 * Leaving a page waits until no API request or body read has been under way for `quietMs`, since a page starts its reads
 * one after another (session, then cart), and for `busyMs` at most, since a test may hold an answer back on purpose.
 */
const quietMs = 250;
const busyMs = 2_000;

/** `GET /api/orders/{…}`: the method and the path, with ids and tracking numbers masked and no query. */
export function routeLabel(method: string, path: string): string {
  const masked = path.split('?')[0].split('/').map((part) => /[\dA-Z]/.test(part) ? '{…}' : part).join('/');
  return `${method} ${masked}`;
}

/** Puts an unread body, or a request without an answer, in the run output and in the test's annotations. */
function reportUnread(label: string, what = 'Response body not read'): void {
  console.log(`${what}: ${label}`);
  test.info().annotations.push({ type: what.toLowerCase(), description: label });
}

/** Makes reading `entry[key]` throw `why`, so no scan can pass over it. */
function refuse(entry: object, key: string, why: string): void {
  Object.defineProperty(entry, key, { configurable: true, enumerable: true, get() { throw new Error(why); } });
}

/** Gives `entry[key]` its value again after `refuse`. */
function fill(entry: object, key: string, value: unknown): void {
  Object.defineProperty(entry, key, { configurable: true, enumerable: true, writable: true, value });
}

/**
 * Runs in the page: reads a copy of every API answer to its end. Chrome and Edge finish an answer only once the page has
 * read its body, and the app leaves some unread (a `401` it retries, the registration answer), so Playwright would wait
 * for those for ever. The app still gets the real answer, untouched, from the real server.
 */
export function readAnswerCopies(): void {
  const marked = window as Window & { answerCopiesRead?: true };
  if (marked.answerCopiesRead) return;
  marked.answerCopiesRead = true;
  const real = window.fetch;
  window.fetch = async (input, init) => {
    const response = await real(input, init);
    if (new URL(response.url || location.href).pathname.startsWith('/api/')) {
      response.clone().arrayBuffer().catch(() => undefined);
    }
    return response;
  };
}

type Leaving = 'goto' | 'reload' | 'goBack' | 'goForward';

/**
 * Collects the response-body reads a recorder starts; each fills `entry[key]`. `settled()` waits for all of them. A read
 * on the current page is awaited in full, so a body that never arrives fails the test by its timeout. A read that began
 * before the main frame last navigated is awaited for at most five seconds: Chrome may never finish the body of a request
 * the navigation cancelled.
 *
 * The page's own `goto`, `reload`, `goBack` and `goForward` first wait for the page's API requests (at most two
 * seconds) and then for the body reads under way, so the answers are read before the document that received them is gone.
 *
 * Every document opened from now on runs `readAnswerCopies`, so an answer the app ignores is finished and read too. An
 * already open one does not, because its session client has kept the browser's own `fetch`; `signIn` and
 * `register` therefore install it too. A page signed in another way needs a new document after its recorder starts.
 *
 * A body that was given up on, or whose read failed, is unread: it is reported by method and masked path, and reading
 * `entry[key]` throws from then on. A scan for private data therefore fails instead of passing over it.
 *
 * The same holds for a request a recorder announces with `sent`: until its body has been read, reading `entry[key]` throws.
 * `settled()` gives the requests under way two seconds to be answered and reports those that were not. A test that
 * leaves a request unanswered on purpose names it with `unanswered`.
 */
export function bodyReads(page: Pick<Page, 'on'> & Partial<Pick<Page, Leaving | 'addInitScript'>>, report: (label: string, what?: string) => void = reportUnread, graceMs = leftBehindMs) {
  let navigations = 0;
  const pending: { read: Promise<boolean>; startedAt: number; giveUp: () => void }[] = [];
  page.on('framenavigated', (frame) => { if (frame.parentFrame() === null) navigations += 1; });

  const inFlight = new Set<Request>();
  let reading = 0;
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) inFlight.add(request); });
  page.on('response', (response) => { inFlight.delete(response.request()); });
  page.on('requestfailed', (request) => { inFlight.delete(request); });

  const copying = page.addInitScript?.(readAnswerCopies);
  copying?.catch(() => undefined); // awaited, and so reported, before the page is left

  const waiting = new Map<object, { key: string; empty: unknown; label: string; reported: boolean }>();

  const announced = new WeakSet<object>();
  const notRead = (label: string) => `${label} was not answered, or its body is not read yet; await settled(), or name it with unanswered() if that is the case's purpose`;

  const settledReads = async (): Promise<void> => {
    while (pending.length > 0) {
      await Promise.all(pending.splice(0).map(async ({ read, startedAt, giveUp }) => {
        let timer: NodeJS.Timeout | undefined;
        const outcome = startedAt === navigations ? read
          : Promise.race([read, new Promise<boolean>((resolve) => { timer = setTimeout(resolve, graceMs, false); })]);
        if (!await outcome) giveUp();
        clearTimeout(timer);
      }));
    }
  };

  const settled = async (): Promise<void> => {
    await settledReads();
    for (let waited = 0; inFlight.size > 0 && waited < busyMs; waited += 25) {
      await new Promise((resolve) => { setTimeout(resolve, 25); });
      await settledReads();
    }
    for (const request of waiting.values()) {
      if (!request.reported) report(request.label, 'Request not answered');
      request.reported = true;
    }
  };

  const readFirst = <A extends unknown[], R>(leave: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    for (let waited = 0, quiet = 0; quiet < quietMs && waited < busyMs; waited += 25) {
      quiet = inFlight.size + reading === 0 ? quiet + 25 : 0;
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
    await settledReads();
    await copying;
    return leave(...args);
  };
  if (page.goto) page.goto = readFirst(page.goto.bind(page));
  if (page.reload) page.reload = readFirst(page.reload.bind(page));
  if (page.goBack) page.goBack = readFirst(page.goBack.bind(page));
  if (page.goForward) page.goForward = readFirst(page.goForward.bind(page));

  return {
    /** Announces a request; its `entry[key]` cannot be read before `add` has read the answer's body. */
    sent<K extends string>(entry: { [key in K]: unknown }, key: K, call: { method: string; path: string }): void {
      const label = routeLabel(call.method, call.path);
      waiting.set(entry, { key, empty: entry[key], label, reported: false });
      announced.add(entry);
      refuse(entry, key, notRead(label));
    },
    /** Names the `count` requests to `label` that this test left without an answer on purpose; fails for another number. */
    unanswered(label: string, count = 1): void {
      const named = [...waiting].filter(([, request]) => request.label === label);
      if (named.length !== count) throw new Error(`${named.length} requests to ${label} were left without an answer, not ${count}`);
      for (const [entry, { key, empty }] of named) {
        waiting.delete(entry);
        fill(entry, key, empty);
      }
    },
    add<K extends string, V>(entry: { [key in K]: V }, key: K, body: Promise<V>, call: { method: string; path: string; status?: number | null }): void {
      if (announced.has(entry)) refuse(entry, key, notRead(routeLabel(call.method, call.path)));
      waiting.delete(entry);
      let unread = false;
      const giveUp = () => {
        if (unread) return;
        unread = true;
        const label = `${routeLabel(call.method, call.path)}${call.status ? ` (${call.status})` : ''}`;
        refuse(entry, key, `The response body of ${label} was not read; settle the recorder before leaving the page`);
        report(label);
      };
      const read = body.then((value) => { if (!unread) fill(entry, key, value); return true; }, () => false);
      reading += 1;
      void read.then(() => { reading -= 1; });
      pending.push({ read, startedAt: navigations, giveUp });
    },
    settled,
  };
}
