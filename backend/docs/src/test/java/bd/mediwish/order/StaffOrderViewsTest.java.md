# `StaffOrderViewsTest.java`

Source: [`src/test/java/bd/mediwish/order/StaffOrderViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/order/StaffOrderViewsTest.java)

[`StaffOrderViews`](../../../../../main/java/bd/mediwish/order/StaffOrderViews.java.md) (Ticket 34 U-B3, 35, 36, 37, 38, 39, 41, 42 and 43).

- Queue item type, review, money and time formats; review derived from the decisions for the current contents revision; history is the placement then the stored changes.
- Payment figures come from the active collection only; a table covers refunded, open, refundable, the approval or record floor, how often the excess question is asked and `ownOrder`.
- One filled detail holds exactly the contract keys at every level, with nulls, original figures, revisions, the cancellation request and refunds, and no customer identity key.
- The text forms of the header, payment, history, review, revision, collection, refund, request and coordination note records leave out entered notes, reasons, amounts and usernames. Other records have the default text form. Adding the request notes changes no other header field.
