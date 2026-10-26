# `AdminProfileControllerTest.java`

Direct controller boundary tests use a real six-component Admin principal and a mocked service. An unknown body field and malformed/short UUID spellings throw `InvalidRequestException` before any service call. Valid search forwards the normalized email, page, size and actor ID; detail forwards the parsed subject UUID and actor.

Four tests failed behaviorally against a no-op controller stub before implementation. Exact serialization and HTTP error mappings belong to rules and real integration tests rather than direct method calls. Verification counts and commands are recorded in Ticket 13 T4 evidence.
