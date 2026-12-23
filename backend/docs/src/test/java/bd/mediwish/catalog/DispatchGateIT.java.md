# `DispatchGateIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DispatchGateIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DispatchGateIT.java)

Ticket 40 (tags `integration`, `contract`, `regression`; I1; K5, K6; AC1, AC2; Tickets 08, 14, 37, 38, 39): the dispatch gate, tried with the assignee's real pickup. Closed means `409 STALE_UPDATE` at the current version, `pickupAllowed: false`, nothing written and no dispatched revision. 5 tests:

- **Only a current approval opens the gate.** A flagged Order is made Ready while its review is pending. It stays closed while pending, with the Product's flag switched off and with every cancellation cutoff value (`CONFIRMED`, `READY_FOR_DELIVERY`, `OUT_FOR_DELIVERY`; the default is restored); approval opens it and the approved revision is dispatched.
- **A revision closes it again (`revisionRegatesReadyOrder`, `@cross-39-40`, AC4).** A real revision of a flagged line makes an approved Ready Order pending and lists it for review; an approval at the old version is `409`; a second approval opens the gate, both review rows are kept and revision 2 is dispatched.
- **The dispatched snapshot stays.** With a new contents revision seeded by SQL (no command revises a dispatched Order), approve, reject, ready, assignment and pickup are `409`; dispatched revision, instant, lines and rows never change.
- **An assignee who is no longer eligible.** Become a Customer (old token `401`, new one `403`), a Moderator (`401`, `404`) or closing (`404`): nothing written, still Ready, `eligible: false`, not in the picker; staff reassign and the other person picks up.
- **Decisions outlive their author.** After a Moderator who approved, readied and rejected is made a Customer, the rows and names stay, the assignee picks up, and the waiting rejection notice is sent once.
