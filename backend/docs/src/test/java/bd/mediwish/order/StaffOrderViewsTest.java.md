# `StaffOrderViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderViewsTest.java)

Ticket 34 U-B3 for [`StaffOrderViews`](../../../../../main/java/bd/mediwish/order/StaffOrderViews.java.md): order type, review derivation, money and time formats; the constant `NOT_COLLECTED` payment; history is the placement then the stored changes in order; the serialized queue item and detail hold exactly the contract keys at every level and no customer identity key. 4 tests.

Ticket 45: the detail's key list ends with `guestAccess`; a guest Order projects exactly `{credentialVersion}`.

Ticket 37 (U-B4): `ReviewState` derived from decisions per revision; `reviews` order and nulls; `ReviewEntry.toString` omits the reason; the key sets include `reviews`.

Ticket 40: the detail key list adds `deliveryPerson` and `assignments` before `guestAccess`; the header helper passes no assignee.

Ticket 41 (U-B5): history key sets include `note`; `aFailedEntryCarriesItsNoteOnlyInTheJsonAndPaymentStaysUncollected`.

Ticket 42 U-B4: the widened `payment` keys in order (`method, state, payable, collected, excess, collections`) and the entry keys; figures from the active entry only (a voided entry alone stays `NOT_COLLECTED`; 70.50 against 67.25 gives excess 3.25; a short amount gives 0.00); `null` usernames; `Payment` and `CollectionEntry` text forms hold no amount, note, reason or username.
Ticket 38 U-B7: history entries end with `byCustomer`; a customer `CANCELLED` entry is marked with a null actor and note, a staff one keeps its reason, and `toString` omits both.

Ticket 39 (U-B7): the detail keys gain `revision` and `revisions`, the line keys `line`, `originalQuantity` and `originalLineTotal`, the summary `originalTotal`; a revision's keys and redacted text form; a removed line shows quantity 0 and `0.00` beside its original.

Ticket 35 U-B4: the twelve payment keys; `theRefundFiguresTheFloorAndOwnOrderFollowTheOpenRequest`.

Ticket 36 U-B4: `RefundEntry.of` takes the Refund columns; `minApproval` is now the record floor for an `APPROVED` entry (it was null); `recordedRefundsFormRAndTheFloorsFollowTheUnreturnedExcess` covers R as the sum of the Refunds, the open amount capped at C - R, the unreturned excess floor (148.75 with R 100, 0.01 once R passes the excess, with no excess check asked), the record floor for approvals above and below the excess, the `refund` key last in the entry JSON, exactly for `COMPLETED`, and the redacted text forms.

Ticket 43 U-B5: the queue item JSON ends `status`, `cancellationRequested`, `review`; the detail keys have `cancellationRequest` between `assignments` and `guestAccess`. New tests pin the request keys and the derived outcome (open, `DELIVERED`, `RETURNED`), the notes, the invariant breach for a never dispatched status, `withNotes`, and that no text form holds a note.
