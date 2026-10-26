# AdminProfileRulesTest.java

U1-01 through U1-10 test the public feature rules and exact JSON projections: wildcard escaping, normalization, raw controls, object/filter types, numeric bounds/overflow, visible-state allow-list, address order/isDefault, pending mobile/verification independence, summary privacy and audit-factory metadata. Uses plain JUnit/parameterized cases and the application's default JsonMapper. A deliberately missing escape rule was observed failing before implementation.
