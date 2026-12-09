# `AlertMessages.java`

Source: [`src/main/java/bd/mediwish/monitoring/AlertMessages.java`](../../../../../../../src/main/java/bd/mediwish/monitoring/AlertMessages.java)

Renders an alert notice as an English `OutgoingEmail` from `messages.properties`: subject `monitoring.alert.subject` (the Ticket 54 [`DeploymentEnvironment`](../environment/DeploymentEnvironment.java.md) value `production` or `testing`, title, state), so a testing process never labels an alert as production and body `monitoring.alert.body` (alert name, state, since, value, and a pointer to `GET /actuator/health` for Admin or Moderator). A resolved `NOTIFICATIONS_EXHAUSTED` reads "none in the last <exhausted-window>"; other resolved values are `n/a`. No Order, Tracking Number, contact, credential or stack trace is ever included. Unit test: [`AlertMessagesTest`](../../../../../test/java/bd/mediwish/monitoring/AlertMessagesTest.java.md).
