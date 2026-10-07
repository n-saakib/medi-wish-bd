import { createRequire } from 'node:module';
import { appendFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';

// IPC delivers cancellation inside the CLI process so Windows runs Playwright teardown.
let cancellation: ReturnType<typeof setInterval> | undefined;
const cancel = () => {
  process.env.MEDI_WISH_BROWSER_CANCELLED = '1';
  if (cancellation) return;
  cancellation = setInterval(() => {
    if (process.listenerCount('SIGINT')) {
      clearInterval(cancellation);
      void (async () => {
        try {
          await Promise.all(getEventListeners(process, 'medi-wish-browser-cancel').map(cleanup => cleanup()));
        } catch {
          const artifact = process.env.MEDI_WISH_BROWSER_DIAGNOSTICS;
          if (artifact) appendFileSync(artifact, 'Browser owned setup cleanup failed. Inspect test API and database resources.\n');
        }
        process.emit('SIGINT');
      })();
    }
  }, 20);
  cancellation.unref();
};
process.on('message', message => {
  if (message === 'cancel-browser-run') cancel();
});
process.on('disconnect', cancel);
// Use the installed public CLI without importing private Playwright runner APIs.
createRequire(import.meta.url)('../node_modules/playwright/cli.js');
