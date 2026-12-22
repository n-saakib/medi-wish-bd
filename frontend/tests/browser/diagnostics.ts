import { appendFileSync } from 'node:fs';

/** What a diagnostics value may look like: a number, a rule name, a message key or a route file. Never a sentence. */
const safe = /^[A-Za-z0-9_./()[\]-]{1,120}$/;

const checked = (value: string | number): string => (safe.test(String(value)) ? String(value) : 'other');

/**
 * Adds one `<label> key=value …` line to the protected browser diagnostics (`tools/browser-test.ts`, the only record CI
 * keeps of a run); without `MEDI_WISH_BROWSER_DIAGNOSTICS` (a local run) it does nothing. The artifact is published, so
 * pass only constants of this repository (case and rule names, route files, message keys) and numbers, never page text or
 * fixture data. As a second guard, a name or value with a space, quote or other unusual character is written as `other`.
 */
export function recordDiagnostic(label: string, fields: Record<string, string | number>): void {
  const artifact = process.env.MEDI_WISH_BROWSER_DIAGNOSTICS;
  if (!artifact) return;
  const parts = Object.entries(fields).map(([name, value]) => `${checked(name)}=${checked(value)}`);
  appendFileSync(artifact, `${[label, ...parts].join(' ')}\n`);
}
