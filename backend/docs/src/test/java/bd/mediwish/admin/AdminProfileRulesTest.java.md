# AdminProfileRulesTest.java

U1-01 through U1-10 test the public feature rules and exact JSON projections: wildcard escaping, normalization, raw controls, object/filter types, numeric bounds/overflow, visible-state allow-list, address order/isDefault, summary privacy and audit-factory metadata. Uses plain JUnit/parameterized cases and the application's default JsonMapper. A deliberately missing escape rule was observed failing before implementation.

Ticket 47 (U-B7): `VISIBLE_STATES` excludes `CLOSED`, so a closed account is hidden from the Admin profile read and search; every state is an explicit decision (visible: `ACTIVE`, `CLOSURE_REQUESTED`; hidden: `CLOSED`).
