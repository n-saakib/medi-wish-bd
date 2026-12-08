package bd.mediwish.order;

/** No Order has the requested Tracking Number; answered as {@code 404 NOT_FOUND} without echoing the number. */
public final class OrderNotFoundException extends RuntimeException {}
