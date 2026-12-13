# `NotificationFailureAlertSeparationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/NotificationFailureAlertSeparationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/NotificationFailureAlertSeparationIT.java)

Ticket 52 IT-52-04 (tags `integration`, `contract`; AC4; C14; @cross-53-52): customer-message failures stay distinct from Ticket 53 service alerts. App 1 (synthetic operator address) runs a, b, e, d in that order, since d and e build on b's fired alert; c runs alone on app 2, needing an alert not yet fired. Neither app is shared with another class. 5 tests:

- **a.** A refused message is listed and shown but raises no service alert.
- **b.** Retries used up show in both views, each without the other's data.
- **e.** Diagnostics are unchanged: staff read health, Customer `403`, anonymous `401`.
- **d.** A follow-up delists the Order and clears no alert.
- **c.** A failing alert email becomes no customer message and changes no Order view.
