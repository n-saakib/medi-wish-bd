# `tests/browser/bengaliDigitsSupport.ts`

Source: [`../../../tests/browser/bengaliDigitsSupport.ts`](../../../tests/browser/bengaliDigitsSupport.ts)

Two small helpers of the Ticket 65 typed-number tests (not a spec). `bengaliOf(latin)` maps each ASCII digit 0–9 of a string to the Bengali digit U+09E6–U+09EF at the same value and leaves other characters alone. `freshMobile()` returns a synthetic 11-digit mobile (`019` and eight random digits) that is unique enough for a run. Used by [`banglaDigits.spec.ts`](banglaDigits.spec.ts.md) and the inverted API specs [`addressesApi.spec.ts`](addressesApi.spec.ts.md), [`profileApi.spec.ts`](profileApi.spec.ts.md) and [`catalogApi.spec.ts`](catalogApi.spec.ts.md). Data is synthetic.
