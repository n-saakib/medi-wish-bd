# `tests/browser/guestPasswordEmailSupport.ts`

Source: [`../../../tests/browser/guestPasswordEmailSupport.ts`](../../../tests/browser/guestPasswordEmailSupport.ts)

Shared helpers of the Ticket 32 guest password email cases ([`ticket-32-e2e.md`](../../ticket-32-e2e.md)); not a spec. It is independent of production code, so a contract drift fails here. A password, Tracking Number, mobile or email never goes into an assertion message, title or error built here.

- **Contract:** `guestEmailRoutes`, `guestEmailCopy` and `adminOnlyPattern`.
- **Setting and fixtures:** `settingAdmin`, `readGuestEmailOption`, `withGuestEmailOption` (always restores), `pinGuestEmailOptionOff` (a whole spec file), `test` (the cart `test` that turns the option off after each test), `seedGuestEmailProduct` and `syntheticCheckoutEmail`.
- **Checks:** `expectSettingAnswer`, `expectSendResult`, `expectGuestEmailError`, `expectSentBody`, `expectPasswordEmail` and `expectOptionsOff`.
- **Capture and database:** `captureDirectory`, `passwordEmailsTo`, `sendOutcomeRows`, `storedGuestEmail` and `verifierFingerprint`.
- **Requests and pages:** `isPasswordEmailRequest`, `isCheckoutOptionsRequest`, `passwordEmailResponseWhere`, `fulfillSendOutcome`, `recordSends`, `passwordEmailUi`, `guestEmailSettingsUi`, `openGuestCheckout`, `openGuestCheckoutAfterOptions` and `pressSend`.

Unit checks: [`tests/guestHelpers.test.ts`](../guestHelpers.test.ts.md).
