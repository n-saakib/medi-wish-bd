package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.security.crypto.password.PasswordEncoder;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.placed;
import static bd.mediwish.catalog.CheckoutApi.trackingNumber;
import static bd.mediwish.catalog.CheckoutApi.withSavedAddress;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 25 IT-1: account and guest happy paths over real HTTP and PostgreSQL. The stored rows equal the contract
 * (4.3, 5), each line snapshot equals the public price route at placement, the account cart is emptied, one outbox row
 * is written, and every nullable column is inserted as a typed NULL and read back.
 */
@Tag("integration")
@Tag("contract")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CheckoutIT {
    /** Rows read as JSON keep each NUMERIC's scale. */
    private static final JsonMapper ROWS = JsonMapper.builder()
            .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS).build();

    private DiscountTestApi api;
    private CheckoutApi checkout;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        checkout = new CheckoutApi(api);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    // IT-1
    @Test
    void anAccountOrderStoresItsSnapshotEmptiesTheCartAndWritesOneOutboxRow() throws Exception {
        var medicine = checkout.listed("MEDICINE", "100.00", "120.00");
        String discounted = (String) medicine.get("id");
        var discount = api.discount(checkout.admin(), "PRODUCT", UUID.fromString(discounted), "PERCENTAGE", "10",
                TODAY, null);
        String plain = checkout.product("35.50");
        var customer = api.actor("CUSTOMER");
        var lines = List.of(line(discounted, 2), line(plain, 1));
        checkout.fillCart(customer, lines);
        var discountedPrice = priceRoute(api, discounted);
        var plainPrice = priceRoute(api, plain);
        var body = checkout.body(UUID.randomUUID(), lines);
        assertThat(body.get("expectedTotal")).isEqualTo("232.75");                        // 2 x 90.00 + 35.50 + 17.25

        var answer = placed(checkout.placeAccount(customer, body), 201, false);
        var order = object(answer.get("order"));
        assertThat(object(order.get("summary"))).containsExactlyEntriesOf(ordered("items", "215.50", "saving", "20.00",
                "deliveryFee", "17.25", "total", "232.75"));
        String tracking = trackingNumber(answer);

        var address = object(body.get("address"));
        var row = orderRow(tracking);
        assertThat(row).containsEntry("status", "PLACED").containsEntry("payment_method", "COD")
                .containsEntry("customer_user_id", customer.userId().toString())
                .containsEntry("guest_binding_hash", null).containsEntry("guest_password_verifier", null)
                .containsEntry("placement_id", body.get("placementId").toString())
                .containsEntry("recipient_name", address.get("recipientName")).containsEntry("mobile", address.get("mobile"))
                .containsEntry("address_line", address.get("addressLine")).containsEntry("city", address.get("city"))
                .containsEntry("items_total", "215.50").containsEntry("saving_total", "20.00")
                .containsEntry("delivery_fee", "17.25").containsEntry("original_total", "232.75")
                .containsEntry("priced_on", TODAY.toString());
        assertThat((String) row.get("request_fingerprint")).matches("[0-9a-f]{64}");
        assertThat(OffsetDateTime.parse((String) row.get("placed_at")).toInstant())
                .isEqualTo(Instant.parse((String) order.get("placedAt")));

        var stored = lines(tracking);
        assertThat(stored).hasSize(2);
        assertThat(stored.get(0)).containsExactlyEntriesOf(storedLine(1, discounted, medicine.get("name"),
                medicine.get("genericName"), medicine.get("saleUnit"), 2, "100.00", "120.00",
                (String) discountedPrice.get("price"), (String) discountedPrice.get("saving"),
                (String) discount.get("id"), "PRODUCT", "PERCENTAGE", "10.00", "180.00"));
        assertThat(discountedPrice).containsEntry("price", "90.00").containsEntry("saving", "10.00");
        var equipment = api.get(checkout.admin(), plain);
        assertThat(stored.get(1)).containsExactlyEntriesOf(storedLine(2, plain, equipment.get("name"), null,
                equipment.get("saleUnit"), 1, "35.50", null, (String) plainPrice.get("price"),
                (String) plainPrice.get("saving"), null, null, null, null, "35.50"));

        assertThat(api.database().single("SELECT count(*) FROM cart_lines WHERE user_id = ?", Long.class,
                customer.userId())).isZero();
        assertThat(api.database().query("SELECT event_type || '|' || (created_at = o.placed_at) FROM outbox_events e "
                + "JOIN orders o ON o.id = e.order_id WHERE o.tracking_number = ?", r -> r.getString(1), tracking))
                .containsExactly("ORDER_PLACED|true");
    }

    // IT-1
    @Test
    void aGuestOrderStoresOnlyTheBindingHashAndAnArgon2VerifierOfTheShownPassword() throws Exception {
        String plain = checkout.product("12.00");
        var guest = checkout.guest();
        var lines = List.of(line(plain, 3));
        var body = checkout.body(UUID.randomUUID(), lines);

        var answer = placed(checkout.placeGuest(guest, body), 201, true);
        assertThat(object(object(answer.get("order")).get("summary"))).containsExactlyEntriesOf(ordered("items",
                "36.00", "saving", "0.00", "deliveryFee", "17.25", "total", "53.25"));
        String tracking = trackingNumber(answer);
        String password = (String) answer.get("guestPassword");

        var row = orderRow(tracking);
        assertThat(row).containsEntry("customer_user_id", null)
                .containsEntry("guest_binding_hash", sha256(guest.binding()));
        String verifier = (String) row.get("guest_password_verifier");
        assertThat(verifier).startsWith("$argon2id$").doesNotContain(password);
        var encoder = api.application().bean(PasswordEncoder.class);
        assertThat(encoder.matches(password.replace("-", "").toUpperCase(Locale.ROOT), verifier)).isTrue();
        assertThat(encoder.matches(password, verifier)).as("only the canonical form is hashed").isFalse();
        assertThat(lines(tracking)).singleElement().satisfies(stored -> assertThat(stored)
                .containsEntry("generic_name", null).containsEntry("mrp", null).containsEntry("discount_id", null)
                .containsEntry("discount_target_type", null).containsEntry("discount_kind", null)
                .containsEntry("discount_value", null).containsEntry("line_total", "36.00"));
        assertThat(api.database().single("SELECT count(*) FROM outbox_events e JOIN orders o ON o.id = e.order_id "
                + "WHERE o.tracking_number = ?", Long.class, tracking)).isOne();
    }

    // IT-1: the saved-address variant reads the owner's row (cross-story detail lives in CheckoutAddressIT).
    @Test
    void anAccountOrderMayUseASavedAddressAndAGuestMayNot() throws Exception {
        String plain = checkout.product("20.00");
        var customer = api.actor("CUSTOMER");
        UUID saved = UUID.randomUUID();
        var create = new LinkedHashMap<String, Object>(CheckoutApi.address());
        create.put("id", saved);
        create.put("label", "Home");
        create.put("isDefault", true);
        assertThat(api.send("POST", "/api/user/me/addresses", customer, create).statusCode()).isEqualTo(201);
        checkout.fillCart(customer, List.of(line(plain, 1)));
        var body = withSavedAddress(checkout.body(UUID.randomUUID(), List.of(line(plain, 1))), saved);

        String tracking = trackingNumber(placed(checkout.placeAccount(customer, body), 201, false));
        assertThat(orderRow(tracking)).containsEntry("recipient_name", create.get("recipientName"))
                .containsEntry("mobile", create.get("mobile")).containsEntry("address_line", create.get("addressLine"))
                .containsEntry("city", create.get("city"));

        var before = checkout.fingerprint();
        var refused = checkout.placeGuest(checkout.guest(), body);
        assertError(refused, 400, "INVALID_REQUEST");
        assertThat(checkout.fingerprint()).isEqualTo(before);
    }

    private Map<String, Object> orderRow(String trackingNumber) throws Exception {
        var rows = api.database().query("SELECT row_to_json(o)::text FROM orders o WHERE tracking_number = ?",
                r -> r.getString(1), trackingNumber);
        assertThat(rows).hasSize(1);
        return text(rows.getFirst());
    }

    private List<Map<String, Object>> lines(String trackingNumber) throws Exception {
        var rows = new ArrayList<Map<String, Object>>();
        for (String json : api.database().query("SELECT row_to_json(l)::text FROM order_lines l JOIN orders o "
                + "ON o.id = l.order_id WHERE o.tracking_number = ? ORDER BY l.line_number", r -> r.getString(1),
                trackingNumber)) {
            var row = text(json);
            row.remove("order_id");
            rows.add(row);
        }
        return rows;
    }

    /** A JSON row with every value as text (numbers keep their scale), nulls kept. */
    private static Map<String, Object> text(String json) {
        var tree = ROWS.readTree(json);
        var row = new LinkedHashMap<String, Object>();
        for (var name : tree.propertyNames()) {
            var value = tree.get(name);
            row.put(name, value.isNull() ? null : value.isNumber() ? value.decimalValue().toPlainString()
                    : value.isBoolean() ? value.booleanValue() : value.asString());
        }
        return row;
    }

    private static Map<String, Object> storedLine(int number, String itemId, Object name, Object genericName,
                                            Object saleUnit, int quantity, String sellingPrice, String mrp,
                                            String unitPrice, String unitSaving, String discountId, String targetType,
                                            String kind, String value, String lineTotal) {
        var line = new LinkedHashMap<String, Object>();
        line.put("line_number", Integer.toString(number));
        line.put("item_type", "PRODUCT");
        line.put("item_id", itemId);
        line.put("name", name);
        line.put("generic_name", genericName);
        line.put("sale_unit", saleUnit);
        line.put("require_validation", false);
        line.put("quantity", Integer.toString(quantity));
        line.put("selling_price", sellingPrice);
        line.put("mrp", mrp);
        line.put("unit_price", unitPrice);
        line.put("unit_saving", unitSaving);
        line.put("discount_id", discountId);
        line.put("discount_target_type", targetType);
        line.put("discount_kind", kind);
        line.put("discount_value", value);
        line.put("line_total", lineTotal);
        return line;
    }

    private static Map<String, Object> ordered(Object... keysAndValues) {
        var map = new LinkedHashMap<String, Object>();
        for (int i = 0; i < keysAndValues.length; i += 2) map.put((String) keysAndValues[i], keysAndValues[i + 1]);
        return map;
    }

    static String sha256(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.US_ASCII)));
    }
}
