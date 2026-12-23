# `AdminProfileControllerTest.java`

Direct controller boundary tests use a real six-component Admin principal and a mocked service. An unknown search field and malformed/short UUID spellings throw `InvalidRequestException` before any service call; a valid search then forwards the normalized email, page, size and actor ID; detail forwards the parsed subject UUID and actor.

 Exact serialization and HTTP error mappings belong to rules and real integration tests rather than direct method calls. Verification counts and commands are recorded in Ticket 13 T4 evidence.
