# `AccountClosureSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureSecurityIT.java)

Ticket 46 IT-46-05 (tags `integration`, `security`; `OutputCaptureExtension`; cross tags 03 and 08).

- Credential-less, bad-token, revoked-session and guest-cookie requests are `401`; the token closes only its own account and extra `userId`/`username` keys are `400`.
- Admin, Moderator and DeliveryPerson, each created with a known password (`staff(role)`) and sent that right password (plus one wrong one), get `403` on both routes with nothing written, counted or audited; the Customer control gets `200`.
- Route inventory (`HandlerMappingIntrospector`) lists exactly `GET` and `POST`; `PUT`, `PATCH` and `DELETE` are `403` (denied by the route table).
- The limit of 5 is shared with Ticket 11 profile confirmations: the sixth attempt is `429 TOO_MANY_ATTEMPTS` and the right password is still refused.
- Broken JSON is `400` not counted; a 1 KiB password is `400 INVALID_REQUEST` not counted; `\u0001` and an unpaired surrogate are counted wrong passwords, never `500` (observed statuses printed). Every hostile body carries a distinctive marker and the captured log must not hold it (with the `HTTP response status=` positive control).
- `text/plain`, a form type or no content type is `415`; a body over 16 KiB (padded with a marker, which must not reach the log) is `400` with and without a token; a trailing slash is `403`, and `%2F`, dot segments, `%00` and `;` in the path are `400` (firewall), each with nothing written and the real route still working.
- Responses have exact key sets and no secret; the log holds no password, token, cookie, mobile, email, address or Tracking Number, with the `HTTP response status=` positive control.

Ticket 47 change: the three requests that expected `CLOSING, 0` (the token's own user, the staff control, the encoded-path control) first give the Customer one Placed Order and expect `CLOSING, 1`, so the cases keep their 46 intent; the staff control's progress read answers `ACTIVE, 1`.
