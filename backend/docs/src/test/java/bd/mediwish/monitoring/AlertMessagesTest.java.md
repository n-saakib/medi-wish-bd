# `AlertMessagesTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java)

Ticket 53 U-53-03 for `AlertMessages`: the 4.4 email with subject `Medi Wish {environment}: {title} {FIRING|RESOLVED}` and exactly the body lines `Alert`, `State`, `Since`, `Value`, `Details: GET /actuator/health (Admin or Moderator).`. Titles come from `monitoring.alert.<ALERT>.title` in `messages.properties` (every alert has one; the wording is not pinned here). Resolved emails carry `Value: n/a`; a resolved `NOTIFICATIONS_EXHAUSTED` has the exact line `Value: none in the last PT1H`; the body is exactly five `Field: value` lines. 5 tests.

## Ticket 54 deployment identity in the subject

`AlertMessages` takes the `DeploymentEnvironment` instead of the retired `app.monitoring.environment` label (planned constructor `AlertMessages(source, properties, environment)`). Subjects now start `Medi Wish production: ` for the production identity; `theSubjectNamesTheDeploymentIdentity` checks `Medi Wish testing: ` for `TESTING`. Written test-first; compiles once the Ticket 54 production code exists.

## Ticket 65 (Bangla default)

Ticket 65 U-B5: every alert in every state renders the same English email under a `bn-BD` and an `en-US` JVM default (fallback on and off), with the English root-bundle titles and no Bengali text. Regression guard that passes today.

Ticket 65: reads the shared message bundle with `ResourceBundle.getBundle("messages", Locale.ROOT)`, the English root bundle, so the result does not depend on the JVM's default language (a `bn` host would otherwise read `messages_bn`). No assertion changed.
