# `PayableOrder.java`

Source: [`src/main/java/bd/mediwish/payment/PayableOrder.java`](../../../../../../../src/main/java/bd/mediwish/payment/PayableOrder.java)

Ticket 27. The locked Order as the initiation needs it: id, status, payment method, `original_total`, the delivery snapshot (recipient name, mobile, address line, city), the line count and the account email (null for a guest Order). Read only inside the decision transaction.
