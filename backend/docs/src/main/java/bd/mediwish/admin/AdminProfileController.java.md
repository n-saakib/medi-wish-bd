# `AdminProfileController.java`

Two Admin-only profile-read routes under `/api/admin/users`, independent of the existing role-management controller. `POST /profile-search` accepts a strict JSON body through `AdminProfileRules.searchRequest`; `GET /{userId}/profile` validates the complete UUID spelling before lookup. Both pass the authenticated actor ID to `AdminProfileService`, which returns exact read projections and commits metadata audit in the same transaction.

The production security chain authenticates the current session and checks the current Admin role before either handler. Search is Bearer-only and CSRF-exempt; its 16 KiB limit runs after authorization. Existing bounded errors, English messages and request correlation apply; no input or profile data is logged. No profile or address mutation is exposed.

`AdminProfileControllerTest` protects invalid body/ID refusal and normalized delegation with a real principal. Production-chain tests and real HTTP/PostgreSQL integrations prove authorization, mapping, fields and audit separately.
