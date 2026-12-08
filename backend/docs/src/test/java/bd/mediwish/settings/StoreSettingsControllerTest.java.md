# `StoreSettingsControllerTest.java`

Source: [`src/test/java/bd/mediwish/settings/StoreSettingsControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/settings/StoreSettingsControllerTest.java)

Ticket 32 U1 for [`StoreSettingsController`](../../../../../main/java/bd/mediwish/settings/StoreSettingsController.java.md) over a mocked service: the read and the change answer `{"enabled":...}` with the principal as actor; empty, malformed, non-object, non-boolean, null and extra-key bodies are `400` and `text/plain` is `415`, all before the service. 2 tests.
