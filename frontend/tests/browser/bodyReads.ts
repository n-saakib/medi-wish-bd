import { test, type Page } from '@playwright/test';

/** How long `settled()` still waits for a body whose page has moved on. A complete body arrives at once. */
const leftBehindMs = 5_000;

/** `GET /api/orders/{…}`: the method and the path, with ids and tracking numbers masked and no query. */
export function routeLabel(method: string, path: string): string {
  const masked = path.split('?')[0].split('/').map((part) => /[\dA-Z]/.test(part) ? '{…}' : part).join('/');
  return `${method} ${masked}`;
}

/** Puts an unread body in the run output and in the test's annotations. */
function reportUnread(label: string): void {
  console.log(`Response body not read: ${label}`);
  test.info().annotations.push({ type: 'response body not read', description: label });
}

/**
 * Collects the response-body reads a recorder starts; each fills `entry[key]`. `settled()` waits for all of them. A read
 * on the current page is awaited in full, so a body that never arrives fails the test by its timeout. A read that began
 * before the main frame last navigated is awaited for at most five seconds: Chrome may never finish the body of a request
 * the navigation cancelled.
 *
 * A body that was given up on, or whose read failed, is unread: it is reported by method and masked path, and reading
 * `entry[key]` throws from then on. A scan for private data therefore fails instead of passing over it. If that happens,
 * call `settled()` before the test leaves the page.
 */
export function bodyReads(page: Pick<Page, 'on'>, report: (label: string) => void = reportUnread, graceMs = leftBehindMs) {
  let navigations = 0;
  const pending: { read: Promise<boolean>; startedAt: number; giveUp: () => void }[] = [];
  page.on('framenavigated', (frame) => { if (frame.parentFrame() === null) navigations += 1; });
  return {
    add<K extends string, V>(entry: { [key in K]: V }, key: K, body: Promise<V>, call: { method: string; path: string }): void {
      let unread = false;
      const giveUp = () => {
        if (unread) return;
        unread = true;
        const label = routeLabel(call.method, call.path);
        Object.defineProperty(entry, key, {
          configurable: true, enumerable: true,
          get() { throw new Error(`The response body of ${label} was not read; settle the recorder before leaving the page`); },
        });
        report(label);
      };
      const read = body.then((value) => { if (!unread) entry[key] = value; return true; }, () => false);
      pending.push({ read, startedAt: navigations, giveUp });
    },
    async settled(): Promise<void> {
      while (pending.length > 0) {
        await Promise.all(pending.splice(0).map(async ({ read, startedAt, giveUp }) => {
          let timer: NodeJS.Timeout | undefined;
          const outcome = startedAt === navigations ? read
            : Promise.race([read, new Promise<boolean>((resolve) => { timer = setTimeout(resolve, graceMs, false); })]);
          if (!await outcome) giveUp();
          clearTimeout(timer);
        }));
      }
    },
  };
}
