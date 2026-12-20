import { probeHealth, waitForHealth } from '../src/lib/health.ts';

const args = process.argv.slice(2);
const seconds = Number(args[1]);
const waiting = args.length === 2 && args[0] === '--wait'
  && /^\d+$/.test(args[1]) && seconds >= 1 && seconds <= 600;

if (args.length && !waiting) {
  console.error('Usage: health-probe.ts [--wait <seconds: 1-600>]');
  process.exitCode = 2;
} else {
  const baseUrl = process.env.MEDI_WISH_API_URL ?? 'http://127.0.0.1:8080';
  const healthy = (result: { liveness: string; readiness: string }) => result.liveness === 'up' && result.readiness === 'up';
  const result = waiting
    ? await waitForHealth(baseUrl, {
      timeoutMs: seconds * 1000,
      onChange: (state) => console.log(healthy(state) ? 'healthy' : `waiting: ${state.liveness}/${state.readiness}`),
    })
    : await probeHealth(baseUrl);
  if (!waiting) console.log(JSON.stringify(result));
  process.exitCode = healthy(result) ? 0 : 1;
}
