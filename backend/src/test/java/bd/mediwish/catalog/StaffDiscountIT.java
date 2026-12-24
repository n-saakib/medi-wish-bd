package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import jakarta.persistence.EntityManagerFactory;
import org.assertj.core.api.SoftAssertions;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/** Staff Discounts over real transactions with a discount-only calendar: dates, history, prices and bounds. */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
class StaffDiscountIT {
    @Test
    void inclusiveStartAndEndDatesTransitionWithoutWritingOrMovingTheAuthenticationClock() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            UUID category = id(api.category(admin));
            var product = api.activeProduct(admin, category, "150.00");
            var unpriced = api.product(admin, category);
            LocalDate start = TODAY.plusDays(1);
            var categoryDiscount = api.discount(admin, "CATEGORY", category, "PERCENTAGE", "15", start,
                    start.plusDays(2));
            var productDiscount = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", start,
                    start.plusDays(2));
            var productDiscountId = productDiscount.get("id");

            // A flat Discount may not reach the price; an unpriced Product takes one and is priced from it later.
            UUID ownCategory = id(api.category(admin));
            var full = api.activeProduct(admin, ownCategory, "150.00");
            String rowsBeforeRefusal = discountRows(api);
            assertError(api.send("POST", "/api/staff/discounts", admin, DiscountTestApi.createBody(UUID.randomUUID(),
                    "PRODUCT", id(full), "FLAT", "150.00", TODAY, null)), 409, "DISCOUNT_EXCEEDS_PRICE");
            assertThat(discountRows(api)).as("refused flat Discount writes nothing").isEqualTo(rowsBeforeRefusal);
            var later = api.product(admin, ownCategory);
            var early = api.discount(admin, "PRODUCT", id(later), "FLAT", "20.00", TODAY, TODAY);
            later = api.price(admin, later, "30.00");
            assertPrice(later, "10.00", early.get("id"));

            // Three Discounts whose id, creation and update orders differ, to tell the list orders apart.
            var ordered = api.activeProduct(admin, ownCategory, "100.00");
            var first = ordered(api, admin, ordered, "00000002", start, start.plusDays(2));
            var second = ordered(api, admin, ordered, "00000003", start.plusDays(1), start.plusDays(2));
            var third = ordered(api, admin, ordered, "00000001", start.plusDays(1), start.plusDays(2));
            // Each is known by the last digit of its id prefix.
            var three = Map.of(first, "2", second, "3", third, "1");
            assertThat(api.database().update("UPDATE discounts SET updated_at = '2000-01-02T00:00:00Z' WHERE id = ?",
                    UUID.fromString(second))).isOne();
            for (String older : List.of(first, third)) {
                assertThat(api.database().update("UPDATE discounts SET updated_at = '2000-01-01T00:00:00Z' "
                        + "WHERE id = ?", UUID.fromString(older))).isOne();
            }
            var softly = new SoftAssertions();

            assertPrice(api.get(admin, product.get("id")), "150.00", null);
            assertThat(items(api.list(admin, "SCHEDULED", 20), "items")).extracting(row -> row.get("id"))
                    .containsExactlyInAnyOrder(categoryDiscount.get("id"), productDiscountId, first, second, third);
            softly.assertThat(pageByPage(api, admin, "SCHEDULED", three)).as("scheduled order")
                    .containsExactly("2", "1", "3");
            String rowsBefore = discountRows(api);

            api.today(start);
            assertPrice(api.get(admin, product.get("id")), "127.50", categoryDiscount.get("id"));
            assertPrice(api.get(moderator, product.get("id")), "127.50", categoryDiscount.get("id"));
            var page = json(api.send("GET", "/api/staff/products?size=20", admin, null));
            assertThat(items(page, "items")).anySatisfy(row -> {
                assertThat(row.get("id")).isEqualTo(product.get("id"));
                assertPrice(row, "127.50", categoryDiscount.get("id"));
            }).anySatisfy(row -> assertThat(row).containsEntry("id", unpriced.get("id"))
                    .containsEntry("effectivePrice", null).containsEntry("appliedDiscount", null));
            assertThat(items(api.list(admin, "ACTIVE", 20), "items")).extracting(row -> row.get("id"))
                    .containsExactlyInAnyOrder(categoryDiscount.get("id"), productDiscountId, first);

            api.today(start.plusDays(2));
            assertPrice(api.get(admin, product.get("id")), "127.50", categoryDiscount.get("id"));
            softly.assertThat(pageByPage(api, admin, "ACTIVE", three)).as("active order")
                    .containsExactly("1", "3", "2");
            api.today(start.plusDays(3));
            assertPrice(api.get(admin, product.get("id")), "150.00", null);
            assertThat(items(api.list(admin, "ENDED", 20), "items")).extracting(row -> row.get("id"))
                    .containsExactlyInAnyOrder(categoryDiscount.get("id"), productDiscountId, early.get("id"),
                            first, second, third);
            softly.assertThat(pageByPage(api, admin, "ENDED", three)).as("ended order")
                    .containsExactly("3", "1", "2");
            assertError(api.send("PUT", "/api/staff/discounts/" + categoryDiscount.get("id"), admin,
                    DiscountTestApi.updateBody(categoryDiscount, Map.of("value", "16"))), 409, "DISCOUNT_ENDED");
            assertThat(discountRows(api)).isEqualTo(rowsBefore);
            // Staff password sign-in still works after changing only the promotion date.
            assertThat(api.actor("ADMIN").token()).isNotBlank();
            softly.assertAll();
        }
    }

    @Test
    void oneRequestKeepsPageCountsPricesAndHistoryCoherentAcrossMidnight() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            var ending = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, TODAY);
            var starting = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "20", TODAY.plusDays(1), null);
            var calendar = api.application().bean(MovableDiscountCalendar.Calendar.class);
            for (String status : List.of("ACTIVE", "SCHEDULED")) {
                calendar.advanceAfterFirstRead(TODAY, TODAY.plusDays(1));
                var page = api.list(admin, status, 20);
                assertThat(page).containsEntry("totalItems", 1)
                        .containsEntry("counts", Map.of("active", 1, "scheduled", 1));
                assertThat(items(page, "items")).singleElement().satisfies(row ->
                        assertThat(row).containsEntry("id", ("ACTIVE".equals(status) ? ending : starting).get("id"))
                                .containsEntry("status", status));
            }
            calendar.advanceAfterFirstRead(TODAY, TODAY.plusDays(1));
            var detail = api.get(admin, product.get("id"));
            assertPrice(detail, "90.00", ending.get("id"));
            var events = items(detail, "history").stream()
                    .filter(entry -> ((String) entry.get("changeType")).startsWith("DISCOUNT_")).toList();
            assertThat(events).singleElement().satisfies(entry -> {
                assertThat(entry).containsEntry("changeType", "DISCOUNT_STARTED");
                assertThat(DiscountTestApi.object(entry.get("discount"))).containsEntry("value", "10");
            });
            // A fresh request now samples the later date and sees both the end and new start.
            var fresh = api.get(admin, product.get("id"));
            assertPrice(fresh, "80.00", starting.get("id"));
            assertThat(items(fresh, "history").stream()
                    .filter(entry -> ((String) entry.get("changeType")).startsWith("DISCOUNT_"))).hasSize(3);

            // Every Product on one staff page is priced from the same date.
            api.today(TODAY);
            UUID category = id(api.category(admin));
            var first = api.activeProduct(admin, category, "100.00");
            var second = api.activeProduct(admin, category, "200.00");
            var endingToday = api.discount(admin, "CATEGORY", category, "PERCENTAGE", "10", TODAY, TODAY);
            var fromTomorrow = api.discount(admin, "CATEGORY", category, "PERCENTAGE", "20", TODAY.plusDays(1), null);
            calendar = api.application().bean(MovableDiscountCalendar.Calendar.class);
            calendar.advanceAfterFirstRead(TODAY, TODAY.plusDays(1));
            var listed = json(api.send("GET", "/api/staff/products?size=20", admin, null));
            assertThat(items(listed, "items")).extracting(row -> row.get("id"))
                    .containsExactlyInAnyOrder(product.get("id"), first.get("id"), second.get("id"));
            assertPagePrices(listed, Map.of(product.get("id"), List.of("90.00", ending.get("id")),
                    first.get("id"), List.of("90.00", endingToday.get("id")),
                    second.get("id"), List.of("180.00", endingToday.get("id"))));
            var reread = json(api.send("GET", "/api/staff/products?size=20", admin, null));
            assertThat(items(reread, "items")).extracting(row -> row.get("id"))
                    .containsExactlyInAnyOrder(product.get("id"), first.get("id"), second.get("id"));
            assertPagePrices(reread, Map.of(product.get("id"), List.of("80.00", starting.get("id")),
                    first.get("id"), List.of("80.00", fromTomorrow.get("id")),
                    second.get("id"), List.of("160.00", fromTomorrow.get("id"))));
        }
    }

    @Test
    void countsAndHistoryIncludeLosingPromotionsAndDistinguishManualAndCalendarEnd() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin));
            var product = api.activeProduct(admin, category, "100.00");
            var winning = api.discount(admin, "CATEGORY", category, "PERCENTAGE", "15", TODAY, null);
            var losing = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            var scheduled = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "30",
                    LocalDate.of(2099, 1, 1), null);
            // Seed a legitimate stored event at the exact derived start instant to pin the merge tie rule.
            api.database().update("INSERT INTO product_changes (id,product_id,occurred_at,actor_user_id,change_type,"
                            + "old_require_validation,new_require_validation) VALUES (?, ?, ?, ?, 'CATALOG_UPDATED',false,false)",
                    UUID.randomUUID(), id(product), Timestamp.from(TODAY.atStartOfDay(DiscountCalendar.ZONE).toInstant()),
                    admin.userId());
            assertCounts(api, admin, 2, 1);
            var history = items(api.get(admin, product.get("id")), "history");
            assertThat(history.stream().filter(entry -> "DISCOUNT_STARTED".equals(entry.get("changeType"))))
                    .hasSize(2).allSatisfy(entry -> assertThat(entry).containsEntry("actorUsername", null)
                            .containsEntry("occurredAt", "2020-01-14T18:00:00Z"));
            var tied = history.stream().filter(entry -> "2020-01-14T18:00:00Z".equals(entry.get("occurredAt")))
                    .map(entry -> entry.get("changeType")).toList();
            assertThat(tied).containsExactly("CATALOG_UPDATED", "DISCOUNT_STARTED", "DISCOUNT_STARTED");
            assertThat(history.stream().map(entry -> Instant.parse((String) entry.get("occurredAt"))).toList())
                    .isSortedAccordingTo(java.util.Comparator.reverseOrder());

            var manuallyEnded = api.end(admin, losing);
            assertThat(manuallyEnded).containsEntry("status", "ENDED");
            assertCounts(api, admin, 1, 1);
            assertPrice(api.get(admin, product.get("id")), "85.00", winning.get("id"));
            assertThat(items(api.get(admin, product.get("id")), "history")).anySatisfy(entry -> {
                assertThat(entry).containsEntry("changeType", "DISCOUNT_ENDED")
                        .containsEntry("actorUsername", admin.username());
                assertThat(DiscountTestApi.object(entry.get("discount"))).containsEntry("targetType", "PRODUCT")
                        .containsEntry("kind", "PERCENTAGE").containsEntry("value", "10");
            });
            var dateEnding = api.discount(admin, "CATEGORY", category, "FLAT", "1.00", TODAY, TODAY);
            api.today(TODAY.plusDays(1));
            assertCounts(api, admin, 1, 1);
            assertThat(items(api.get(admin, product.get("id")), "history")).anySatisfy(entry -> {
                assertThat(entry).containsEntry("changeType", "DISCOUNT_ENDED").containsEntry("actorUsername", null)
                        .containsEntry("occurredAt", "2020-01-15T18:00:00Z");
                assertThat(DiscountTestApi.object(entry.get("discount"))).containsEntry("kind", "FLAT")
                        .containsEntry("value", "1.00");
            });
            assertThat(api.end(admin, dateEnding)).containsEntry("version", dateEnding.get("version"));
            api.end(admin, scheduled); // actual ended_at precedes its future start instant.
            api.today(LocalDate.of(2100, 1, 1));
            assertThat(items(api.get(admin, product.get("id")), "history"))
                    .noneSatisfy(entry -> assertThat(entry.get("discount"))
                            .isEqualTo(Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "30")));
            assertThat(api.database().single("SELECT count(*) FROM product_changes WHERE change_type "
                    + "IN ('DISCOUNT_STARTED','DISCOUNT_ENDED')", Long.class)).isZero();
        }
    }

    @Test
    void canceledScheduledDiscountsCannotCrowdAnAppliedDiscountOutOfHistory() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            var applied = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            LocalDate future = LocalDate.of(2099, 1, 1);
            for (int index = 0; index < 20; index++) {
                var scheduled = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "30",
                        future.plusDays(index), null);
                assertThat(api.end(admin, scheduled)).containsEntry("status", "ENDED");
            }
            assertThat(api.database().single("SELECT count(*) FROM discounts WHERE ended_at < "
                    + "starts_on::timestamp AT TIME ZONE 'Asia/Dhaka'", Long.class)).isEqualTo(20);

            api.today(future.plusDays(20));
            var detail = api.get(admin, product.get("id"));
            assertPrice(detail, "90.00", applied.get("id"));
            assertThat(items(detail, "history").stream()
                    .filter(entry -> ((String) entry.get("changeType")).startsWith("DISCOUNT_")))
                    .singleElement().satisfies(entry -> {
                        assertThat(entry).containsEntry("changeType", "DISCOUNT_STARTED")
                                .containsEntry("occurredAt", "2020-01-14T18:00:00Z")
                                .containsEntry("actorUsername", null);
                        assertThat(DiscountTestApi.object(entry.get("discount")))
                                .containsExactlyInAnyOrderEntriesOf(Map.of("targetType", "PRODUCT",
                                        "kind", "PERCENTAGE", "value", "10"));
                    });
        }
    }

    @Test
    void moderatorCategoryMovesChangeCurrentPricesAndDeactivatedCategoriesKeepTheirPromotions() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var firstCategory = api.category(admin);
            var secondCategory = api.category(admin);
            var first = api.discount(admin, "CATEGORY", id(firstCategory), "PERCENTAGE", "5", TODAY, null);
            var second = api.discount(admin, "CATEGORY", id(secondCategory), "PERCENTAGE", "10", TODAY, null);
            var product = api.activeProduct(admin, id(firstCategory), "100.00");
            var remaining = api.activeProduct(admin, id(secondCategory), "100.00");
            String before = discountRows(api);
            assertPrice(api.get(admin, product.get("id")), "95.00", first.get("id"));
            product = api.edit(moderator, product, Map.of("categoryId", secondCategory.get("id")));
            assertPrice(product, "90.00", second.get("id"));
            assertThat(json(api.send("GET", "/api/products/" + product.get("id") + "/price", null, null)))
                    .containsEntry("price", "90.00");
            assertThat(items(product, "history").stream().filter(entry -> "DISCOUNT_STARTED".equals(entry.get("changeType")))
                    .map(entry -> (String) DiscountTestApi.object(entry.get("discount")).get("value")))
                    .containsExactly("10");
            product = api.edit(moderator, product, Map.of("categoryId", firstCategory.get("id")));
            assertPrice(product, "95.00", first.get("id"));
            assertThat(json(api.send("GET", "/api/products/" + product.get("id") + "/price", null, null)))
                    .containsEntry("price", "95.00");
            assertThat(api.send("PUT", "/api/staff/categories/" + secondCategory.get("id"), moderator,
                    Map.of("name", secondCategory.get("name"), "active", false,
                            "version", secondCategory.get("version"))).statusCode()).isEqualTo(200);
            assertPrice(api.get(admin, remaining.get("id")), "90.00", second.get("id"));
            assertThat(items(api.list(admin, "ACTIVE", 20), "items"))
                    .anySatisfy(row -> assertThat(row).containsEntry("id", second.get("id"))
                            .containsEntry("status", "ACTIVE"));
            assertThat(discountRows(api)).isEqualTo(before);

            // productCount counts every member, whether or not the Discount applies to it.
            UUID counted = id(api.category(admin));
            UUID elsewhere = id(api.category(admin));
            var flat = api.discount(admin, "CATEGORY", counted, "FLAT", "50.00", TODAY, null);
            var percentage = api.discount(admin, "CATEGORY", elsewhere, "PERCENTAGE", "5", TODAY, null);
            var moving = api.activeProduct(admin, counted, "100.00");
            api.price(admin, api.product(admin, counted), "100.00");
            api.product(admin, counted);
            api.activeProduct(admin, counted, "40.00");
            assertProductCounts(api, admin, flat, 4, percentage, 0);
            moving = api.edit(moderator, moving, Map.of("categoryId", elsewhere.toString()));
            assertProductCounts(api, admin, flat, 3, percentage, 1);
            api.edit(moderator, moving, Map.of("categoryId", counted.toString()));
            assertProductCounts(api, admin, flat, 4, percentage, 0);
        }
    }

    @Test
    @Tag("security")
    void theDiscountLifecycleWritesOneAuditRowPerChangeAndNothingElse(CapturedOutput output) throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "9100.00");
            UUID discountId = UUID.randomUUID();
            var body = DiscountTestApi.createBody(discountId, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            var unrelated = fingerprints(api);
            assertThat(unrelated).containsKeys("products", "product_changes", "users", "user_roles");
            String stored = productRow(api, id(product));
            long version = catalogVersion(api);

            var created = api.send("POST", "/api/staff/discounts", admin, body);
            assertThat(created.statusCode()).isEqualTo(201);
            var view = json(created);
            assertOnlyTheDiscountChanged(api, "create", unrelated, id(product), stored);
            assertThat(catalogVersion(api)).as("create").isEqualTo(version + 1);
            api.restart(TODAY);
            var replay = api.send("POST", "/api/staff/discounts", admin, body);
            assertThat(replay.statusCode()).as("repeated create").isEqualTo(200);
            assertThat(json(replay)).as("repeated create").isEqualTo(view);
            assertOnlyTheDiscountChanged(api, "repeated create", unrelated, id(product), stored);
            assertThat(catalogVersion(api)).as("repeated create").isEqualTo(version + 1);

            String endsOn = TODAY.plusDays(10).toString();
            var update = DiscountTestApi.updateBody(view, Map.of("kind", "FLAT", "value", "4321.87", "endsOn", endsOn));
            var updated = api.send("PUT", "/api/staff/discounts/" + discountId, admin, update);
            assertThat(updated.statusCode()).isEqualTo(200);
            assertThat(json(updated)).containsEntry("version", 1).containsEntry("value", "4321.87");
            assertOnlyTheDiscountChanged(api, "edit", unrelated, id(product), stored);
            var again = api.send("PUT", "/api/staff/discounts/" + discountId, admin, update);
            assertThat(again.statusCode()).as("repeated edit").isEqualTo(200);
            assertThat(json(again)).as("repeated edit").isEqualTo(json(updated));
            assertOnlyTheDiscountChanged(api, "repeated edit", unrelated, id(product), stored);
            assertThat(catalogVersion(api)).as("one edit, sent twice").isEqualTo(version + 2);

            // The Discount is computed from the current selling price, and pricing keeps only that price.
            long changes = productChanges(api, id(product));
            product = api.price(admin, product, "9200.00");
            assertPrice(product, "4878.13", discountId.toString());
            assertThat(productChanges(api, id(product))).isEqualTo(changes + 1);
            assertThat(api.database().single("SELECT concat_ws('|', change_type, old_selling_price, "
                    + "new_selling_price, coalesce(old_mrp::text, '-'), coalesce(new_mrp::text, '-'), "
                    + "coalesce(old_require_validation::text, '-'), coalesce(new_require_validation::text, '-')) "
                    + "FROM product_changes WHERE product_id = ? ORDER BY occurred_at DESC, id LIMIT 1",
                    String.class, id(product))).isEqualTo("PRICE_CHANGED|9100.00|9200.00|-|-|false|false");
            unrelated = fingerprints(api);
            stored = productRow(api, id(product));
            version = catalogVersion(api);

            var end = Map.of("version", json(updated).get("version"));
            var ended = api.send("POST", "/api/staff/discounts/" + discountId + "/end", admin, end);
            assertThat(ended.statusCode()).isEqualTo(200);
            assertThat(json(ended)).containsEntry("status", "ENDED").containsEntry("version", 2);
            assertOnlyTheDiscountChanged(api, "end", unrelated, id(product), stored);
            var endedAgain = api.send("POST", "/api/staff/discounts/" + discountId + "/end", admin, end);
            assertThat(endedAgain.statusCode()).as("repeated end").isEqualTo(200);
            assertThat(json(endedAgain)).as("repeated end").isEqualTo(json(ended));
            assertOnlyTheDiscountChanged(api, "repeated end", unrelated, id(product), stored);
            assertThat(catalogVersion(api)).as("one end, sent twice").isEqualTo(version + 1);

            assertThat(api.database().single("SELECT count(*) FROM discounts WHERE id = ?", Long.class, discountId))
                    .isOne();
            assertThat(api.database().query("SELECT change_type FROM discount_changes WHERE discount_id = ?",
                    row -> row.getString(1), discountId)).containsExactlyInAnyOrder("CREATED", "UPDATED", "ENDED");
            // Each audit row keeps the terms as they stood, the actor and the id of the request that wrote it.
            String snapshot = "|" + admin.userId() + "|%s|FLAT|-|4321.87|" + TODAY + "|" + endsOn;
            assertThat(api.database().query("SELECT concat_ws('|', change_type, actor_user_id, request_id, kind, "
                    + "coalesce(percent::text, '-'), amount, starts_on, ends_on) FROM discount_changes "
                    + "WHERE discount_id = ? AND change_type <> 'CREATED'", row -> row.getString(1), discountId))
                    .containsExactlyInAnyOrder(
                            "UPDATED" + snapshot.formatted(updated.headers().firstValue("X-Request-ID").orElseThrow()),
                            "ENDED" + snapshot.formatted(ended.headers().firstValue("X-Request-ID").orElseThrow()));
            // Four whole digits: a timestamp in a log line cannot spell any of these amounts.
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(admin.token(),
                    (String) product.get("name"), "9100.00", "9200.00", "4321.87", "4878.13"));
        }
    }

    @Test
    void oneCandidateQueryPricesTheWholePageAndDerivedHistoryAddsAtMostTwoStatements() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            UUID category = id(api.category(admin));
            var products = new ArrayList<Map<String, Object>>();
            for (int i = 0; i < 20; i++) products.add(api.activeProduct(admin, category, "100.00"));
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            api.send("GET", "/api/staff/products?size=20", admin, null); // warm the same route.
            statistics.clear();
            var empty = api.send("GET", "/api/staff/products?size=20", admin, null);
            long withoutDiscounts = statistics.getPrepareStatementCount();
            assertThat(empty.statusCode()).isEqualTo(200);
            var expectedProductIds = products.stream().map(product -> product.get("id")).toList();
            var baselineRows = items(json(empty), "items");
            assertThat(baselineRows).extracting(row -> row.get("id"))
                    .containsExactlyInAnyOrderElementsOf(expectedProductIds);
            assertThat(baselineRows).allSatisfy(row -> assertThat(row)
                    .containsEntry("sellingPrice", "100.00").containsEntry("effectivePrice", "100.00")
                    .containsEntry("appliedDiscount", null));
            assertThat(statistics.getQueryStatistics(DiscountRepository.CANDIDATES).getExecutionCount()).isOne();
            statistics.clear();
            api.get(admin, products.getFirst().get("id"));
            long withoutHistory = statistics.getPrepareStatementCount();

            var first = api.discount(admin, "PRODUCT", id(products.getFirst()), "PERCENTAGE", "15", TODAY, null);
            api.discount(admin, "PRODUCT", id(products.get(1)), "FLAT", "2.00", TODAY, null);
            api.discount(admin, "PRODUCT", id(products.get(2)), "PERCENTAGE", "5", TODAY, null);
            var categoryWinner = api.discount(admin, "CATEGORY", category, "PERCENTAGE", "10", TODAY, null);
            api.discount(admin, "CATEGORY", category, "FLAT", "1.00", TODAY, null);
            statistics.clear();
            var discounted = api.send("GET", "/api/staff/products?size=20", admin, null);
            long withDiscounts = statistics.getPrepareStatementCount();
            assertThat(discounted.statusCode()).isEqualTo(200);
            var discountedRows = items(json(discounted), "items");
            assertThat(discountedRows).extracting(row -> row.get("id"))
                    .containsExactlyInAnyOrderElementsOf(expectedProductIds);
            assertThat(discountedRows).allSatisfy(row -> {
                boolean productWinner = products.getFirst().get("id").equals(row.get("id"));
                assertThat(row).containsEntry("sellingPrice", "100.00")
                        .containsEntry("effectivePrice", productWinner ? "85.00" : "90.00");
                assertThat(DiscountTestApi.object(row.get("appliedDiscount")))
                        .containsEntry("id", (productWinner ? first : categoryWinner).get("id"))
                        .containsEntry("targetType", productWinner ? "PRODUCT" : "CATEGORY")
                        .containsEntry("kind", "PERCENTAGE").containsEntry("value", productWinner ? "15" : "10")
                        .containsEntry("saving", productWinner ? "15.00" : "10.00");
            });
            assertThat(withDiscounts).isPositive().isEqualTo(withoutDiscounts);
            assertThat(statistics.getQueryStatistics(DiscountRepository.CANDIDATES).getExecutionCount()).isOne();
            statistics.clear();
            api.get(admin, products.getFirst().get("id"));
            long withHistory = statistics.getPrepareStatementCount();
            assertThat(withHistory).isLessThanOrEqualTo(withoutHistory + 2);

            // Growing relevant history and distinct ending actors must keep username work batched.
            var endingActors = new ArrayList<CatalogTestApi.Actor>();
            endingActors.add(admin);
            for (int i = 1; i < 5; i++) endingActors.add(api.actor("ADMIN"));
            var expectedEnds = new ArrayList<Map<String, Object>>();
            var firstEnd = api.end(endingActors.get(1), first);
            expectedEnds.add(endedEvent(firstEnd, endingActors.get(1)));
            for (int i = 0; i < 20; i++) {
                var discount = api.discount(admin, "PRODUCT", id(products.getFirst()), "PERCENTAGE",
                        Integer.toString(20 + i), TODAY, null);
                var actor = endingActors.get(i % endingActors.size());
                expectedEnds.add(endedEvent(api.end(actor, discount), actor));
            }
            // All manual end timestamps follow the stored fixture events and the 2020 start events.
            expectedEnds.sort(Comparator.comparing(event -> Instant.parse((String) event.get("occurredAt")),
                    Comparator.reverseOrder()));
            var latestTwenty = expectedEnds.subList(0, 20);
            statistics.clear();
            var detailed = api.get(admin, products.getFirst().get("id"));
            long fullHistory = statistics.getPrepareStatementCount();
            assertThat(items(detailed, "history")).hasSize(20);
            assertThat(api.database().single("SELECT count(*) FROM product_changes WHERE product_id = ?",
                    Long.class, id(products.getFirst()))).isEqualTo(3);
            var actualEnds = items(detailed, "history").stream().map(entry -> {
                Map<String, Object> event = new LinkedHashMap<>();
                for (String field : List.of("changeType", "occurredAt", "actorUsername", "discount")) {
                    event.put(field, entry.get(field));
                }
                return event;
            }).toList();
            assertThat(actualEnds).containsExactlyElementsOf(latestTwenty);
            assertThat(fullHistory).isLessThanOrEqualTo(withoutHistory + 2);
            System.out.printf("Discount query counts: page0=%d page5=%d detail0=%d detail5=%d detailMany=%d%n",
                    withoutDiscounts, withDiscounts, withoutHistory, withHistory, fullHistory);
        }
    }

    @Test
    void fiftyDiscountRowsHaveBoundedPayloadAndBatchedNamesCountsAndUsernames() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            UUID category = namedCategory(api, admin, 0);
            var product = api.activeProduct(admin, category, "100.00");
            product = api.edit(admin, product, Map.of("name", "Synthetic " + "x".repeat(150)));
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            var expected = new LinkedHashMap<UUID, Map<String, Object>>();
            var productDiscount = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "1", TODAY, null);
            expected.put(id(productDiscount), Map.of("targetType", "PRODUCT", "targetId", product.get("id"),
                    "targetName", product.get("name"), "updatedByUsername", admin.username()));
            var categoryDiscount = api.discount(admin, "CATEGORY", category, "PERCENTAGE", "1", TODAY, null);
            expected.put(id(categoryDiscount), Map.of("targetType", "CATEGORY", "targetId", category.toString(),
                    "targetName", "Category 00 " + "x".repeat(68), "updatedByUsername", admin.username()));
            api.list(admin, "ACTIVE", 50);
            statistics.clear();
            var small = api.send("GET", "/api/staff/discounts?status=ACTIVE&size=50", admin, null);
            assertThat(small.statusCode()).isEqualTo(200);
            long smallRows = statistics.getPrepareStatementCount();
            var actors = new ArrayList<CatalogTestApi.Actor>();
            actors.add(admin);
            for (int i = 1; i < 5; i++) actors.add(api.actor("ADMIN"));
            for (int i = 2; i < 50; i++) {
                UUID target;
                String targetName;
                String targetType = i % 2 == 0 ? "CATEGORY" : "PRODUCT";
                if (i % 2 == 0) {
                    target = namedCategory(api, admin, i);
                    targetName = "Category %02d ".formatted(i) + "x".repeat(68);
                } else {
                    var targetProduct = api.activeProduct(admin, namedCategory(api, admin, i), "100.00");
                    targetName = "Target %02d ".formatted(i) + "x".repeat(150);
                    target = id(api.edit(admin, targetProduct, Map.of("name", targetName)));
                }
                var actor = actors.get(i % actors.size());
                var discount = api.discount(actor, targetType, target,
                        i % 3 == 0 ? "FLAT" : "PERCENTAGE", i % 3 == 0 ? "1.00" : "1", TODAY, null);
                expected.put(id(discount), Map.of("targetType", targetType, "targetId", target.toString(),
                        "targetName", targetName, "updatedByUsername", actor.username()));
            }
            statistics.clear();
            var full = api.send("GET", "/api/staff/discounts?status=ACTIVE&size=50", admin, null);
            long fiftyRows = statistics.getPrepareStatementCount();
            assertThat(full.statusCode()).isEqualTo(200);
            var rows = items(json(full), "items");
            assertThat(rows).hasSize(50);
            assertThat(rows.stream().map(DiscountTestApi::id).toList())
                    .containsExactlyInAnyOrderElementsOf(expected.keySet());
            for (var row : rows) {
                assertThat(row).containsAllEntriesOf(expected.get(id(row)));
                // Each Product has its own Category; only the original Category target owns one Product.
                Object expectedCount = "PRODUCT".equals(row.get("targetType")) ? null
                        : category.toString().equals(row.get("targetId")) ? 1 : 0;
                assertThat(row).containsEntry("productCount", expectedCount);
            }
            assertThat(rows.stream().map(row -> row.get("targetId")).distinct()).hasSize(50);
            assertThat(items(json(full), "items").stream().map(row -> row.get("updatedByUsername")).distinct()).hasSize(5);
            assertThat(json(full)).containsEntry("totalItems", 50)
                    .containsEntry("counts", Map.of("active", 50, "scheduled", 0));
            assertThat(full.body().getBytes(StandardCharsets.UTF_8).length).isLessThan(64 * 1024);
            // One extra count query is permitted when Spring no longer infers a partial page's total.
            assertThat(fiftyRows).isPositive().isLessThanOrEqualTo(smallRows + 1);
            System.out.printf("Discount list query counts: two=%d fifty=%d payloadBytes=%d%n", smallRows, fiftyRows,
                    full.body().getBytes(StandardCharsets.UTF_8).length);
        }
    }

    /** One PRODUCT Discount with a chosen start of its id, so that id order can be told from the list order. */
    private static String ordered(DiscountTestApi api, CatalogTestApi.Actor admin, Map<String, Object> product,
            String prefix, LocalDate startsOn, LocalDate endsOn) throws Exception {
        String discountId = prefix + UUID.randomUUID().toString().substring(8);
        DiscountTestApi.successful(api.send("POST", "/api/staff/discounts", admin, DiscountTestApi.createBody(
                UUID.fromString(discountId), "PRODUCT", id(product), "PERCENTAGE", "5", startsOn, endsOn)), 201);
        return discountId;
    }

    /** Reads one list a row at a time and names the known Discounts in the order in which they appear. */
    private static List<String> pageByPage(DiscountTestApi api, CatalogTestApi.Actor admin, String status,
            Map<String, String> known) throws Exception {
        var seen = new ArrayList<String>();
        int total = 1;
        for (int page = 0; page < total; page++) {
            var response = DiscountTestApi.successful(api.send("GET",
                    "/api/staff/discounts?status=" + status + "&size=1&page=" + page, admin, null), 200);
            total = ((Number) response.get("totalItems")).intValue();
            for (var row : items(response, "items")) {
                if (known.containsKey((String) row.get("id"))) seen.add(known.get((String) row.get("id")));
            }
        }
        return seen;
    }

    private static void assertPagePrices(Map<String, Object> page, Map<Object, List<Object>> expected) {
        assertThat(items(page, "items")).allSatisfy(row -> {
            assertThat(expected).containsKey(row.get("id"));
            assertPrice(row, (String) expected.get(row.get("id")).getFirst(), expected.get(row.get("id")).getLast());
        });
    }

    private static void assertProductCounts(DiscountTestApi api, CatalogTestApi.Actor admin,
            Map<String, Object> first, int firstCount, Map<String, Object> second, int secondCount) throws Exception {
        var rows = items(api.list(admin, "ACTIVE", 50), "items");
        for (var expected : List.of(List.of(first, firstCount), List.of(second, secondCount))) {
            Object discountId = ((Map<?, ?>) expected.getFirst()).get("id");
            assertThat(rows).filteredOn(row -> discountId.equals(row.get("id"))).singleElement()
                    .satisfies(row -> assertThat(row).containsEntry("productCount", expected.getLast()));
        }
    }

    private static void assertOnlyTheDiscountChanged(DiscountTestApi api, String step, Map<String, String> unrelated,
            UUID product, String stored) throws Exception {
        assertThat(fingerprints(api)).as(step + ": unrelated tables").isEqualTo(unrelated);
        assertThat(productRow(api, product)).as(step + ": stored Product").isEqualTo(stored);
    }

    private static String productRow(DiscountTestApi api, UUID product) throws Exception {
        return api.database().single("SELECT to_jsonb(p)::text FROM products p WHERE id = ?", String.class, product);
    }

    private static long productChanges(DiscountTestApi api, UUID product) throws Exception {
        return api.database().single("SELECT count(*) FROM product_changes WHERE product_id = ?", Long.class, product);
    }

    private static void assertCounts(DiscountTestApi api, CatalogTestApi.Actor admin, int active, int scheduled)
            throws Exception {
        for (String status : List.of("ACTIVE", "SCHEDULED", "ENDED")) {
            assertThat(api.list(admin, status, 20).get("counts")).isEqualTo(Map.of("active", active, "scheduled", scheduled));
        }
    }

    static void assertPrice(Map<String, Object> product, String price, Object discountId) {
        assertThat(product).containsEntry("effectivePrice", price);
        if (discountId == null) assertThat(product).containsEntry("appliedDiscount", null);
        else assertThat(DiscountTestApi.object(product.get("appliedDiscount"))).containsEntry("id", discountId);
    }

    private static String discountRows(DiscountTestApi api) throws Exception {
        return api.database().single("SELECT coalesce(md5(string_agg(row_value, '|' ORDER BY row_value)), '') FROM "
                + "(SELECT t::text AS row_value FROM discounts t UNION ALL SELECT t::text FROM discount_changes t) entries",
                String.class);
    }

    private static Map<String, Object> endedEvent(Map<String, Object> ended, CatalogTestApi.Actor actor) {
        return Map.of("changeType", "DISCOUNT_ENDED", "occurredAt", ended.get("updatedAt"),
                "actorUsername", actor.username(), "discount", Map.of("targetType", ended.get("targetType"),
                        "kind", ended.get("kind"), "value", ended.get("value")));
    }

    private static UUID namedCategory(DiscountTestApi api, CatalogTestApi.Actor actor, int number) throws Exception {
        var category = api.category(actor);
        var renamed = api.send("PUT", "/api/staff/categories/" + category.get("id"), actor,
                Map.of("name", "Category %02d ".formatted(number) + "x".repeat(68), "active", true,
                        "version", category.get("version")));
        assertThat(renamed.statusCode()).isEqualTo(200);
        return id(json(renamed));
    }

    private static long catalogVersion(DiscountTestApi api) throws Exception {
        return api.database().single("SELECT version FROM catalog_version", Long.class);
    }

    private static Map<String, String> fingerprints(DiscountTestApi api) throws Exception {
        var tables = api.database().query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "AND table_type = 'BASE TABLE' AND table_name NOT IN "
                // catalog_version is the Ticket 20 cache key: each Discount command bumps it (asserted above).
                + "('discounts','discount_changes','user_sessions','user_session_refresh_tokens','catalog_version') "
                + "AND table_name NOT LIKE 'databasechangelog%' ORDER BY table_name",
                row -> row.getString(1), api.database().schema());
        Map<String, String> result = new TreeMap<>();
        for (String table : tables) {
            String quoted = "\"" + table.replace("\"", "\"\"") + "\"";
            result.put(table, api.database().single("SELECT count(*)::text || ':' || "
                    + "coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), '') FROM " + quoted + " t", String.class));
        }
        return result;
    }
}
