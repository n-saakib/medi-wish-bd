package bd.mediwish.order;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 33 Customer projection of an Order (and Ticket 30's guest view of the same projection), built from the
 * snapshot columns written at placement and, Ticket 39, the latest support-agreed revision's current figures (no note,
 * actor or revision number). Records keep
 * the JSON key order of contract 4.2 and 4.3; money is a 2-decimal string and {@code placedAt} is
 * {@link Instant#toString()}. Ticket 38 adds {@code cancellation} ({@code SELF_SERVICE}, {@code SUPPORT} or
 * {@code NONE}, D3), computed from the current cutoff by the service; no version, reason, actor or cutoff is shown.
 * Ticket 35 adds the customer {@code payment} (A6), read from {@code cod_collections} and {@code refund_requests} by
 * {@link CustomerPayments}; Ticket 36 adds the completed {@code refunded} total and the Refund's money date (A4).
 */
final class OrderHistoryViews {
    private static final String REQUESTED = "REQUESTED";
    private static final String REJECTED = "REJECTED";
    private static final String REFUNDED = "REFUNDED";

    private OrderHistoryViews() {}

    record OrderPage(List<OrderListItem> items, int page, int size, long totalItems) {}

    record OrderListItem(UUID id, String trackingNumber, String status, String placedAt, String total) {
        static OrderListItem of(UUID id, String trackingNumber, String status, Instant placedAt, BigDecimal total) {
            return new OrderListItem(id, trackingNumber, status, placedAt.toString(), money(total));
        }
    }

    /**
     * Ticket 38 adds {@code cancellation} after {@code status}; Ticket 35 adds {@code payment} (A6) after
     * {@code delivery}. The repository reads them as {@code null} and {@link CustomerPayment#NONE}; the services set
     * both before any answer.
     */
    record OrderDetail(UUID id, String trackingNumber, String status, String cancellation, String paymentMethod,
                       String placedAt, List<OrderLine> lines, Summary summary, Delivery delivery,
                       CustomerPayment payment) {
        OrderDetail withLines(List<OrderLine> lines) {
            return new OrderDetail(id, trackingNumber, status, cancellation, paymentMethod, placedAt,
                    List.copyOf(lines), summary, delivery, payment);
        }

        /** Ticket 38: the customer's cancellation option for this Order's status under the current cutoff. */
        OrderDetail withCancellation(CancellationRules.Option option) {
            return new OrderDetail(id, trackingNumber, status, option.name(), paymentMethod, placedAt, lines, summary,
                    delivery, payment);
        }

        OrderDetail withPayment(CustomerPayment payment) {
            return new OrderDetail(id, trackingNumber, status, cancellation, paymentMethod, placedAt, lines, summary,
                    delivery, payment);
        }
    }

    /** Ticket 30: the guest view of one Order, the same as {@link OrderDetail} without the internal {@code id}. */
    record TrackedOrder(String trackingNumber, String status, String cancellation, String paymentMethod,
                        String placedAt, List<OrderLine> lines, Summary summary, Delivery delivery,
                        CustomerPayment payment) {
        static TrackedOrder of(OrderDetail detail) {
            return new TrackedOrder(detail.trackingNumber(), detail.status(), detail.cancellation(),
                    detail.paymentMethod(), detail.placedAt(), detail.lines(), detail.summary(), detail.delivery(),
                    detail.payment());
        }
    }

    /**
     * Ticket 35 A6: {@code paid} is the active collection's amount or {@code null} [OD8]; {@code canRequestRefund}
     * holds when no request is open (the open one is always the newest visible, D2) and C − R &gt; 0 [OD15];
     * {@code refund} is the newest non-withdrawn request or {@code null}. Ticket 36: {@code refunded} is {@code R}, the
     * recorded Refunds, always present. No id, actor or source. The text form holds no amount or reason (D16).
     */
    record CustomerPayment(String paid, String refunded, boolean canRequestRefund, CustomerRefund refund) {
        /** An unpaid Order with no request; replaced by {@link #of} before any answer. */
        static final CustomerPayment NONE = new CustomerPayment(null, "0.00", false, null);

        static CustomerPayment of(BigDecimal active, BigDecimal refunded, CustomerRefund refund) {
            boolean open = refund != null && (REQUESTED.equals(refund.state()) || RefundRules.APPROVED.equals(
                    refund.state()));
            boolean outstanding = RefundRules.outstanding(active, refunded).signum() > 0;
            return new CustomerPayment(active == null ? null : money(active), money(refunded), !open && outstanding,
                    refund);
        }

        @Override
        public String toString() {
            return "CustomerPayment[canRequestRefund=" + canRequestRefund + "]";
        }
    }

    /**
     * Ticket 35 A6: {@code state} is {@code REQUESTED} (pending), {@code APPROVED}, {@code REJECTED} or (Ticket 36, from
     * the stored {@code COMPLETED}) {@code REFUNDED}; {@code amount} only when approved or, when refunded, the Refund's
     * amount; {@code refundedOn} the Refund's money date ({@code YYYY-MM-DD}) exactly when refunded; {@code reason} the
     * customer's own ({@code null} for an excess request),
     * {@code decisionReason} only when rejected, {@code earlierRejectionReason} [OD22] the staff reason of the
     * rejection that opened a pending excess request ({@code null} otherwise; chosen by the repository's statement).
     * The text form holds no amount or reason (D16).
     */
    record CustomerRefund(String state, String amount, String reason, String decisionReason, String requestedAt,
                          String earlierRejectionReason, String refundedOn) {
        static CustomerRefund of(String storedState, BigDecimal approvedAmount, String reason, String decisionReason,
                                 Instant requestedAt, String earlierRejectionReason, BigDecimal refundAmount,
                                 String refundedOn) {
            String state = RefundRules.PENDING.equals(storedState) ? REQUESTED
                    : RefundRules.COMPLETED.equals(storedState) ? REFUNDED : storedState;
            boolean approved = RefundRules.APPROVED.equals(state);
            boolean refunded = REFUNDED.equals(state);
            return new CustomerRefund(state, approved ? money(approvedAmount) : refunded ? money(refundAmount) : null,
                    reason, REJECTED.equals(state) ? decisionReason : null, requestedAt.toString(),
                    REQUESTED.equals(state) ? earlierRejectionReason : null, refunded ? refundedOn : null);
        }

        @Override
        public String toString() {
            return "CustomerRefund[state=" + state + "]";
        }
    }

    /** Ticket 30: a guest Order's Argon2 verifier and credential version; its {@code toString()} shows none of them. */
    record GuestCredential(UUID id, String verifier, int version) {
        @Override
        public String toString() {
            return "GuestCredential[redacted]";
        }
    }

    /**
     * Ticket 39: {@code quantity} and {@code lineTotal} are the current figures; {@code originalQuantity} is the
     * accepted one. A removed line stays with quantity 0 and total {@code 0.00}.
     */
    record OrderLine(String name, String saleUnit, int quantity, int originalQuantity, String unitPrice,
                     String lineTotal) {
        static OrderLine of(String name, String saleUnit, int quantity, int originalQuantity, BigDecimal unitPrice,
                            BigDecimal lineTotal) {
            return new OrderLine(name, saleUnit, quantity, originalQuantity, money(unitPrice), money(lineTotal));
        }
    }

    /**
     * Ticket 39: the current totals (the accepted ones until a revision) and, last, the {@code originalTotal} placed;
     * {@code total} is the payable.
     */
    record Summary(String items, String saving, String deliveryFee, String total, String originalTotal) {
        static Summary of(BigDecimal items, BigDecimal saving, BigDecimal deliveryFee, BigDecimal total,
                          BigDecimal originalTotal) {
            return new Summary(money(items), money(saving), money(deliveryFee), money(total), money(originalTotal));
        }
    }

    record Delivery(String recipientName, String mobile, String addressLine, String city) {}

    /** Ticket 38: the locked Order's status and version, for a customer or guest cancellation. */
    record Locked(String status, long version) {}

    static String money(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY).toPlainString();
    }
}
