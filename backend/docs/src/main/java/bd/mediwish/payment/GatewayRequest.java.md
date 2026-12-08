# `GatewayRequest.java`

Source: [`src/main/java/bd/mediwish/payment/GatewayRequest.java`](../../../../../../../src/main/java/bd/mediwish/payment/GatewayRequest.java)

Ticket 27. What one session request carries (impl 4.6): merchant reference, attempt amount, the Order's delivery snapshot, and the account email (null for guests, O1). It holds no line count: `num_of_item` is the constant `1`. `toString` prints `GatewayRequest[]`.
