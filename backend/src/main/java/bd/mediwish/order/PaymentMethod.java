package bd.mediwish.order;

/**
 * How an Order is paid (Ticket 27): Cash on Delivery or online through the payment gateway. Stored as its name in
 * {@code orders.payment_method}; COD never reaches the gateway.
 */
public enum PaymentMethod { COD, ONLINE }
