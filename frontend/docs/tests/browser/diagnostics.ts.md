# `tests/browser/diagnostics.ts`

Source: [`../../../tests/browser/diagnostics.ts`](../../../tests/browser/diagnostics.ts)

Shared browser-test helper, not a spec. `recordDiagnostic(label, fields)` appends one `<label> key=value …` line to the protected diagnostics file named by `MEDI_WISH_BROWSER_DIAGNOSTICS` ([`tools/browser-test.ts`](../../tools/browser-test.ts.md)), the only record CI keeps of a browser run. Without that variable (a local run) it does nothing.

The file is published as a CI artifact, so callers pass only constants of this repository (case and rule names, route files, message keys) and numbers, never page text or fixture data. As a second guard a name or value outside `[A-Za-z0-9_./()[]-]`, empty or longer than 120 characters is written as `other`, whole. A value that happens to fit this shape is not caught, so the first rule is the one that matters.

Used by [`storefrontServer.ts`](storefrontServer.ts.md), [`banglaA11y.spec.ts`](banglaA11y.spec.ts.md), [`banglaSweep.spec.ts`](banglaSweep.spec.ts.md) and [`banglaSecurity.spec.ts`](banglaSecurity.spec.ts.md). Covered by [`tests/browserGuards.test.ts`](../browserGuards.test.ts.md).
