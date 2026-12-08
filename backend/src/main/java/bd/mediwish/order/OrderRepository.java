package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import org.springframework.stereotype.Repository;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/**
 * Native SQL over {@code orders}, {@code order_lines} and {@code outbox_events} in the caller's transaction (there is
 * no Order entity). Every nullable parameter is typed in the SQL with {@code CAST}, so a {@code null} never rests on
 * PostgreSQL's type inference. Statements go through the {@link EntityManager}, so Hibernate statistics count them.
 */
@Repository
class OrderRepository {
    private static final String PLACEMENT = """
            SELECT request_fingerprint, tracking_number, placed_at, items_total, saving_total, delivery_fee, original_total,
                status, payment_method
            FROM orders WHERE %s AND placement_id = :placementId
            """;
    private static final String INSERT_ORDER = """
            INSERT INTO orders (id, tracking_number, status, payment_method, customer_user_id, guest_binding_hash,
                guest_password_verifier, placement_id, request_fingerprint, recipient_name, mobile, address_line, city,
                items_total, saving_total, delivery_fee, original_total, priced_on, placed_at, guest_email)
            VALUES (:id, :trackingNumber, 'PLACED', :paymentMethod, CAST(:userId AS uuid), CAST(:bindingHash AS varchar),
                CAST(:verifier AS varchar), :placementId, :fingerprint, :recipientName, :mobile, :addressLine, :city,
                :items, :saving, :fee, :total, :pricedOn, :placedAt, CAST(:guestEmail AS varchar))
            ON CONFLICT DO NOTHING
            """;
    private static final String INSERT_LINES = """
            INSERT INTO order_lines (order_id, line_number, item_type, item_id, name, generic_name, sale_unit,
                require_validation, quantity, selling_price, mrp, unit_price, unit_saving, discount_id,
                discount_target_type, discount_kind, discount_value, line_total)
            VALUES
            """;
    private static final String LINE_VALUES = "(:orderId, :n%1$d, :type%1$d, :item%1$d, :name%1$d, "
            + "CAST(:generic%1$d AS varchar), :unit%1$d, :validation%1$d, :quantity%1$d, :selling%1$d, "
            + "CAST(:mrp%1$d AS numeric), :price%1$d, :saving%1$d, CAST(:discount%1$d AS uuid), "
            + "CAST(:target%1$d AS varchar), CAST(:kind%1$d AS varchar), CAST(:value%1$d AS numeric), :total%1$d)";
    private static final String INSERT_OUTBOX = """
            INSERT INTO outbox_events (id, event_type, order_id, created_at)
            VALUES (:id, 'ORDER_PLACED', :orderId, :createdAt)
            """;

    private final EntityManager entities;

    OrderRepository(EntityManager entities) {
        this.entities = entities;
    }

    /** A stored placement: the fingerprint it was placed with and what its answer shows. */
    record Placement(String fingerprint, PlacementOutcome.OrderSummary order) {}

    /**
     * The Order row to insert; the Tracking Number is chosen per attempt. {@code paymentMethod} is the chosen method
     * (Ticket 27); {@code guestEmail} is the guest checkout email (Ticket 32), null for accounts. {@code toString} leaves
     * out personal data.
     */
    record NewOrder(UUID id, UUID userId, String bindingHash, String verifier, UUID placementId, String fingerprint,
                    AddressFields address, CheckoutPricing.PricedOrder priced, Instant placedAt,
                    PaymentMethod paymentMethod, String guestEmail) {
        @Override
        public String toString() {
            return "NewOrder[id=" + id + "]";
        }
    }

    Optional<Placement> findPlacementByAccount(UUID userId, UUID placementId) {
        return placement(entities.createNativeQuery(PLACEMENT.formatted("customer_user_id = :scope"))
                .setParameter("scope", userId), placementId);
    }

    Optional<Placement> findPlacementByGuest(String bindingHash, UUID placementId) {
        return placement(entities.createNativeQuery(PLACEMENT.formatted("guest_binding_hash = :scope"))
                .setParameter("scope", bindingHash), placementId);
    }

    /** 1 when inserted; 0 when any unique index already holds the row (same placement or Tracking Number taken). */
    int insertOrder(NewOrder order, String trackingNumber) {
        var priced = order.priced();
        var address = order.address();
        return entities.createNativeQuery(INSERT_ORDER)
                .setParameter("id", order.id())
                .setParameter("trackingNumber", trackingNumber)
                .setParameter("paymentMethod", order.paymentMethod().name())
                .setParameter("userId", order.userId())
                .setParameter("bindingHash", order.bindingHash())
                .setParameter("verifier", order.verifier())
                .setParameter("placementId", order.placementId())
                .setParameter("fingerprint", order.fingerprint())
                .setParameter("recipientName", address.recipientName())
                .setParameter("mobile", address.mobile())
                .setParameter("addressLine", address.addressLine())
                .setParameter("city", address.city())
                .setParameter("items", priced.items())
                .setParameter("saving", priced.saving())
                .setParameter("fee", priced.deliveryFee())
                .setParameter("total", priced.total())
                .setParameter("pricedOn", priced.pricedOn())
                .setParameter("placedAt", order.placedAt())
                .setParameter("guestEmail", order.guestEmail())
                .executeUpdate();
    }

    /** All lines in one multi-row statement, numbered from 1 in request order. */
    void insertLines(UUID orderId, List<CheckoutPricing.LineSnapshot> lines) {
        var sql = new StringBuilder(INSERT_LINES);
        for (int i = 0; i < lines.size(); i++) sql.append(i == 0 ? "" : ",\n").append(LINE_VALUES.formatted(i));
        Query query = entities.createNativeQuery(sql.toString()).setParameter("orderId", orderId);
        for (int i = 0; i < lines.size(); i++) {
            var line = lines.get(i);
            query.setParameter("n" + i, (short) (i + 1))
                    .setParameter("type" + i, line.item().type().name())
                    .setParameter("item" + i, line.item().id())
                    .setParameter("name" + i, line.name())
                    .setParameter("generic" + i, line.genericName())
                    .setParameter("unit" + i, line.saleUnit())
                    .setParameter("validation" + i, line.requireValidation())
                    .setParameter("quantity" + i, line.quantity())
                    .setParameter("selling" + i, line.sellingPrice())
                    .setParameter("mrp" + i, line.mrp())
                    .setParameter("price" + i, line.unitPrice())
                    .setParameter("saving" + i, line.unitSaving())
                    .setParameter("discount" + i, line.discountId())
                    .setParameter("target" + i, line.discountTargetType())
                    .setParameter("kind" + i, line.discountKind())
                    .setParameter("value" + i, line.discountValue())
                    .setParameter("total" + i, line.lineTotal());
        }
        int rows = query.executeUpdate();
        if (rows != lines.size()) throw new IllegalStateException("Order lines were not all inserted");
    }

    /** The one durable {@code ORDER_PLACED} intent; Ticket 26 reads the Order itself, so there is no payload. */
    void insertOutbox(UUID id, UUID orderId, Instant createdAt) {
        entities.createNativeQuery(INSERT_OUTBOX)
                .setParameter("id", id)
                .setParameter("orderId", orderId)
                .setParameter("createdAt", createdAt)
                .executeUpdate();
    }

    private static Optional<Placement> placement(Query query, UUID placementId) {
        List<?> rows = query.setParameter("placementId", placementId).getResultList();
        if (rows.isEmpty()) return Optional.empty();
        Object[] row = (Object[]) rows.getFirst();
        return Optional.of(new Placement((String) row[0], new PlacementOutcome.OrderSummary((String) row[1],
                instant(row[2]), (BigDecimal) row[3], (BigDecimal) row[4], (BigDecimal) row[5], (BigDecimal) row[6],
                (String) row[7], PaymentMethod.valueOf((String) row[8]))));
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case Instant instant -> instant;
            case OffsetDateTime offset -> offset.toInstant();
            case Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalStateException("Unexpected timestamp type");
        };
    }
}
