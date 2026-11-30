# `ContactChangeSecurity.java`

Source: [ContactChangeSecurity.java](../../../../../../../src/main/java/bd/mediwish/auth/ContactChangeSecurity.java)

Public component that `ProfileService` calls after a confirmed email and/or mobile change has been flushed. `changed(userId, emailChanged, mobileChanged, currentSessionId)` runs in the caller's transaction (`MANDATORY`): it records `EMAIL_CHANGED` and/or `MOBILE_CHANGED` with the requesting session ID, then revokes every other active session of the User through `SessionService.revokeOthersForUser`, storing `email-changed` when the email changed and `mobile-changed` otherwise. The requesting session stays active. With neither change it does nothing. No message is sent.
