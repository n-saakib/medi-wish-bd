package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 40: the pure parts of {@link DispatchTestApi} (bodies, the D14 item check, the key walk); Ticket 41 key. */
class DispatchTestApiTest {
    @Test
    void bodiesCarryExactlyTheContractKeys() {
        UUID person = UUID.fromString("9b1c0a52-2f4e-4c55-8a51-6b7a0f3c2d11");
        assertThat(DispatchTestApi.readyBody(4, person)).containsExactly(Map.entry("version", 4L),
                Map.entry("deliveryPersonId", "9b1c0a52-2f4e-4c55-8a51-6b7a0f3c2d11"));
        var missing = DispatchTestApi.readyBody(0, null);
        assertThat(missing).containsOnlyKeys("version", "deliveryPersonId");
        assertThat(missing.get("deliveryPersonId")).isNull();
        assertThat(DispatchTestApi.pickupBody(6)).isEqualTo(Map.of("version", 6L));
    }

    @Test
    void theDeliveryItemCheckAcceptsExactlyTheD14Keys() {
        assertThat(DispatchTestApi.expectDeliveryItem(item())).containsEntry("cashToCollect", "67.25");

        var extra = item();
        extra.put("customerId", UUID.randomUUID().toString());
        assertThatThrownBy(() -> DispatchTestApi.expectDeliveryItem(extra)).isInstanceOf(AssertionError.class);

        var priced = item();
        var pricedLine = line();
        pricedLine.put("unitPrice", "25.00");
        priced.put("lines", List.of(pricedLine));
        assertThatThrownBy(() -> DispatchTestApi.expectDeliveryItem(priced)).isInstanceOf(AssertionError.class);

        var outAndAllowed = item();
        outAndAllowed.put("status", DispatchTestApi.OUT);
        assertThatThrownBy(() -> DispatchTestApi.expectDeliveryItem(outAndAllowed)).isInstanceOf(AssertionError.class);
    }

    @Test
    void keysAreCollectedAtEveryDepth() {
        assertThat(DispatchTestApi.keys(Map.of("a", List.of(Map.of("b", Map.of("c", 1))), "d", "x")))
                .containsExactlyInAnyOrder("a", "b", "c", "d");
        assertThat(DispatchTestApi.FORBIDDEN_KEYS).doesNotContainAnyElementsOf(DispatchTestApi.ITEM_KEYS)
                .doesNotContainAnyElementsOf(DispatchTestApi.LINE_KEYS);
    }

    private static Map<String, Object> item() {
        var item = new LinkedHashMap<String, Object>();
        item.put("id", "3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
        item.put("trackingNumber", "MW-7K3Q-92XD");
        item.put("version", 3);
        item.put("status", DispatchTestApi.READY);
        item.put("pickupAllowed", true);
        item.put("recipientName", "Synthetic Recipient");
        item.put("mobile", "01700000000");
        item.put("addressLine", "House 4, Road 2");
        item.put("city", "Dhaka");
        item.put("lines", List.of(line()));
        item.put("cashToCollect", "67.25");
        item.put("previousAttempt", null);
        item.put("cancellationRequested", false);
        return item;
    }

    private static Map<String, Object> line() {
        var line = new LinkedHashMap<String, Object>();
        line.put("name", "Synthetic");
        line.put("saleUnit", "1 piece");
        line.put("quantity", 2);
        return line;
    }
}
