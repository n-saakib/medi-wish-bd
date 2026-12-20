import { createRequire } from 'node:module';

// IPC delivers cancellation inside the CLI process so Windows runs Playwright teardown.
let cancellation: ReturnType<typeof setInterval> | undefined;
const cancel = () => {
  process.env.MEDI_WISH_BROWSER_CANCELLED = '1';
  if (cancellation) return;
  cancellation = setInterval(() => {
    if (process.listenerCount('SIGINT')) {
      clearInterval(cancellation);
      process.emit('SIGINT');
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
