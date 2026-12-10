# `DeliveryOutcomePathIT.java`

Source: [`src/test/java/bd/mediwish/catalog/DeliveryOutcomePathIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/DeliveryOutcomePathIT.java)

Ticket 41 IT-41-02 (tags `integration`, `contract`, `regression`; I1): each outcome path walked step by step by a `Path` helper that checks, per step, the exact status rows (transition, actor, note), version + 1, exactly one outbox row of the step's type, the unchanged dispatched snapshot, the assignment rows (one more only for a retry to another person) and the assignee. Rows: a Out→Delivered; b failed→retry→delivered to the same and to another person; c failed→returned; d failed→retry→failed→returned (both notes in order, two `ORDER_DELIVERY_FAILED`); e a reviewed Order keeps its approved revision and review rows; f a guest Order whose tracking view shows the status only.
