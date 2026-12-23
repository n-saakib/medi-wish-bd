# `ReportIsolationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReportIsolationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReportIsolationIT.java)

Tickets 48 to 51 environment isolation (tags `integration`, `security`; `@cross-54-48`, `@cross-54-49`, `@cross-54-50`): a PRODUCTION and a TESTING application run side by side, each on its own schema. A TESTING start on the PRODUCTION schema is `EnvironmentIsolationIT`.

| Method | What it proves |
| --- | --- |
| `testingActivityIsNotInTheProductionReport` | TESTING activity is absent from PRODUCTION's work queues, report, CSV file and Most Sold ranking and present in TESTING's; each database keeps its environment identity; the Most Sold tables have no environment column |
