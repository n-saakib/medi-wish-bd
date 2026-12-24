package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The staff catalog journey, its contract and its guards over real HTTP against a run-owned PostgreSQL schema. */
@Tag("integration")
@Tag("contract")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
class StaffCatalogIT {
    private static final String PRODUCTS = "/api/staff/products";
    private static final String CATEGORIES = "/api/staff/categories";

    @Test
    void moderatorCreatesAdminPricesAndActivatesThenRestartKeepsTheOffer() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var moderator = api.actor("MODERATOR");
            var admin = api.actor("ADMIN");
            var category = api.category(moderator, "Pain relief " + UUID.randomUUID());
            UUID categoryId = UUID.fromString((String) category.get("id"));
            var medicine = api.medicine(moderator, categoryId);
            String id = (String) medicine.get("id");
            UUID productId = UUID.fromString(id);
            assertThat(medicine).containsEntry("active", false).containsEntry("status", "NEEDS_PRICE")
                    .containsEntry("sellingPrice", null).containsEntry("version", 0);
            assertThat(changeTypes(medicine)).containsExactly("CREATED");

            assertError(api.send("PUT", PRODUCTS + "/" + id, moderator,
                    CatalogTestApi.catalogBody(medicine, Map.of("active", true))), 409, "PRICE_REQUIRED");
            assertThat(api.get(moderator, id)).isEqualTo(medicine);
            Map<String, Object> forbiddenPrice = Map.of("sellingPrice", "11.50", "mrp", "12.00", "version", 0);
            assertError(api.send("PUT", PRODUCTS + "/" + id + "/pricing", moderator, forbiddenPrice),
                    403, "ACCESS_DENIED");
            assertThat(api.database().single("SELECT selling_price FROM products WHERE id = ?", BigDecimal.class,
                    productId)).isNull();
            assertThat(api.get(admin, id)).isEqualTo(medicine);

            var priced = api.price(admin, medicine, "11.50", "12.00");
            assertThat(priced).containsEntry("sellingPrice", "11.50").containsEntry("mrp", "12.00")
                    .containsEntry("version", 1).containsEntry("status", "INACTIVE");
            assertThat(changeTypes(priced)).containsExactly("PRICE_CHANGED", "CREATED");
            assertThat(history(priced).getFirst()).containsEntry("oldSellingPrice", null)
                    .containsEntry("newSellingPrice", "11.50").containsEntry("oldMrp", null)
                    .containsEntry("newMrp", "12.00").containsEntry("actorUsername", admin.username());
            assertThat(api.database().single("SELECT selling_price FROM products WHERE id = ?", BigDecimal.class,
                    productId)).isEqualByComparingTo("11.50");
            // A client that lost the answer sends the same command, with the version it first had.
            assertThat(api.price(admin, medicine, "11.50", "12.00")).as("repeated pricing").isEqualTo(priced);
            assertThat(changeRows(api, productId)).as("repeated pricing adds no history").hasSize(2);

            var active = api.edit(moderator, priced, Map.of("active", true));
            assertThat(active).containsEntry("active", true).containsEntry("status", "ACTIVE")
                    .containsEntry("version", 2);
            assertThat(changeTypes(active)).containsExactly("ACTIVATED", "PRICE_CHANGED", "CREATED");
            var reviewRequired = api.edit(moderator, active, Map.of("requireValidation", true));
            assertThat(history(reviewRequired).getFirst()).containsEntry("changeType", "REQUIRE_VALIDATION_CHANGED")
                    .containsEntry("oldRequireValidation", false).containsEntry("newRequireValidation", true);
            var mrpCleared = api.price(admin, reviewRequired, "11.50", null);
            assertThat(mrpCleared).as("cleared MRP").containsEntry("mrp", null)
                    .containsEntry("sellingPrice", "11.50");
            assertThat(api.database().single("SELECT mrp FROM products WHERE id = ?", BigDecimal.class, productId))
                    .as("stored MRP after clearing").isNull();
            assertThat(history(mrpCleared).getFirst()).as("history of the cleared MRP")
                    .containsEntry("oldMrp", "12.00").containsEntry("newMrp", null);

            var equipment = api.equipment(admin, categoryId);
            UUID equipmentId = UUID.fromString((String) equipment.get("id"));
            var equipmentPriced = api.price(admin, equipment, "450.00", null);
            var equipmentActive = api.edit(admin, equipmentPriced, Map.of("active", true));
            var beforeDeactivation = changeRows(api, equipmentId);
            assertThat(beforeDeactivation).hasSize(3);
            var equipmentInactive = api.edit(admin, equipmentActive, Map.of("active", false));
            var afterDeactivation = changeRows(api, equipmentId);
            assertThat(afterDeactivation).as("history after deactivation").hasSize(4).containsAll(beforeDeactivation);
            assertThat(equipmentInactive).containsEntry("mrp", null).containsEntry("status", "INACTIVE");
            assertThat(changeTypes(equipmentInactive))
                    .containsExactly("DEACTIVATED", "ACTIVATED", "PRICE_CHANGED", "CREATED");
            assertThat(api.get(admin, equipment.get("id"))).isEqualTo(equipmentInactive);
            assertThat(itemIds(list(api, admin, PRODUCTS, "categoryId=" + categoryId + "&status=INACTIVE")))
                    .contains((String) equipment.get("id"));

            // Neither a Product with history nor a Category with Products can be deleted.
            refusedDelete(api, "DELETE FROM products WHERE id = ?", equipmentId);
            refusedDelete(api, "DELETE FROM product_categories WHERE id = ?", categoryId);
            assertThat(api.database().single("SELECT count(*) FROM product_categories WHERE id = ?",
                    Long.class, categoryId)).isOne();
            assertThat(changeRows(api, equipmentId)).containsExactlyElementsOf(afterDeactivation);
            assertThat(api.database().query("SELECT table_name || '.' || column_name "
                    + "FROM information_schema.columns WHERE table_schema = ? AND table_name IN "
                    + "('products','product_categories','product_changes') "
                    + "AND column_name ~* '(stock|quantity|qty|reserv|batch|expir|pack)'",
                    result -> result.getString(1), api.database().schema())).as("stock columns").isEmpty();

            // Every text at exactly its ProductRules maximum is stored and read back unchanged.
            Map<String, Object> texts = Map.of("name", "n".repeat(160), "brandName", "b".repeat(120),
                    "genericName", "g".repeat(200), "manufacturer", "m".repeat(120), "dosageForm", "d".repeat(120),
                    "saleUnit", "u".repeat(80), "description", "x".repeat(4000));
            var longestDraft = CatalogTestApi.draft("MEDICINE", categoryId);
            longestDraft.putAll(texts);
            var longest = api.createProduct(moderator, longestDraft);
            assertThat(longest).as("longest texts").containsAllEntriesOf(texts);
            assertThat(api.get(moderator, longest.get("id"))).as("longest texts read back").isEqualTo(longest);

            api.application().restart();
            assertThat(api.get(moderator, id)).isEqualTo(mrpCleared);
            assertThat(api.get(admin, equipment.get("id"))).isEqualTo(equipmentInactive);
            assertThat(api.get(moderator, longest.get("id"))).isEqualTo(longest);
        }
    }

    @Test
    void listFiltersAndContractExamplesUseLiteralSearchAndExactMoneyStrings() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin, "List category " + UUID.randomUUID());
            var other = api.category(admin, "Other category " + UUID.randomUUID());
            UUID categoryId = UUID.fromString((String) category.get("id"));
            UUID otherId = UUID.fromString((String) other.get("id"));
            String marker = UUID.randomUUID().toString().substring(0, 8);
            var draft = CatalogTestApi.draft("MEDICINE", categoryId);
            draft.put("name", "Medicine 100%_" + marker);
            draft.put("requireValidation", true);
            var needsPrice = api.createProduct(admin, draft);
            var underscoreControl = CatalogTestApi.draft("MEDICINE", categoryId);
            underscoreControl.put("name", "Alpha" + marker);
            var control = api.createProduct(admin, underscoreControl);
            // Found by the brand alone and by the generic name alone: neither text is in a name.
            var branded = CatalogTestApi.draft("MEDICINE", categoryId);
            branded.put("name", "Beta" + marker);
            branded.put("brandName", "Brandonly" + marker);
            var byBrand = api.createProduct(admin, branded);
            var generic = CatalogTestApi.draft("MEDICINE", categoryId);
            generic.put("name", "Gamma" + marker);
            generic.put("genericName", "Genericonly" + marker);
            var byGeneric = api.createProduct(admin, generic);
            var inactive = api.price(admin, api.medicine(admin, categoryId), "11.50", "12.00");
            var active = api.edit(admin, api.price(admin, api.equipment(admin, otherId), "450.00", null),
                    Map.of("active", true));

            assertThat(itemIds(list(api, admin, PRODUCTS, "q=100%25_" + marker)))
                    .containsExactly((String) needsPrice.get("id"));
            assertThat(itemIds(list(api, admin, PRODUCTS, "q=0%25" + marker))).isEmpty();
            assertThat(itemIds(list(api, admin, PRODUCTS, "q=A_pha" + marker))).isEmpty();
            assertThat(itemIds(list(api, admin, PRODUCTS, "q=brandonly" + marker)))
                    .as("brand only").containsExactly((String) byBrand.get("id"));
            assertThat(itemIds(list(api, admin, PRODUCTS, "q=genericonly" + marker)))
                    .as("generic name only").containsExactly((String) byGeneric.get("id"));
            assertThat(itemIds(list(api, admin, PRODUCTS, "categoryId=" + categoryId + "&status=NEEDS_PRICE")))
                    .containsExactly((String) control.get("id"), (String) byBrand.get("id"),
                            (String) byGeneric.get("id"), (String) needsPrice.get("id"));
            assertThat(itemIds(list(api, admin, PRODUCTS, "categoryId=" + categoryId + "&status=INACTIVE")))
                    .containsExactly((String) inactive.get("id"));
            assertThat(itemIds(list(api, admin, PRODUCTS, "status=ACTIVE")))
                    .containsExactly((String) active.get("id"));
            assertThat(itemIds(list(api, admin, PRODUCTS, "reviewRequired=true")))
                    .containsExactly((String) needsPrice.get("id"));
            assertThat(inactive).containsEntry("sellingPrice", "11.50").containsEntry("mrp", "12.00");
            assertThat(active).containsEntry("sellingPrice", "450.00").containsEntry("mrp", null);
            var noToken = api.send("GET", PRODUCTS, (CatalogTestApi.Actor) null, null);
            assertError(noToken, 401, "AUTHENTICATION_REQUIRED");
            assertPageLimit(api, admin, PRODUCTS);
        }
    }

    @Test
    void createRetriesHaveTheDocumentedStatusAndDifferentIntentConflicts() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");

            // Product
            var category = api.category(admin, "Retry " + UUID.randomUUID());
            UUID categoryId = UUID.fromString((String) category.get("id"));
            var draft = CatalogTestApi.draft("MEDICINE", categoryId);
            var created = api.createProduct(admin, draft);
            var retry = api.send("POST", PRODUCTS, admin, draft);
            assertThat(retry.statusCode()).as("Product retry").isEqualTo(200);
            assertThat(json(retry)).as("Product retry").isEqualTo(created);
            var different = new LinkedHashMap<>(draft);
            different.put("name", "Different " + UUID.randomUUID());
            assertError(api.send("POST", PRODUCTS, admin, different), 409, "ID_CONFLICT");
            assertThat(api.get(admin, created.get("id"))).isEqualTo(created);

            // A retry that arrives after later work answers with the record as it is now.
            api.edit(admin, api.price(admin, created, "11.50", "12.00"), Map.of("active", true));
            assertThat(api.send("PUT", CATEGORIES + "/" + categoryId, admin,
                    Map.of("name", category.get("name"), "active", false, "version", 0)).statusCode()).isEqualTo(200);
            UUID productId = UUID.fromString((String) created.get("id"));
            var current = api.get(admin, productId);
            var history = changeRows(api, productId);
            var late = api.send("POST", PRODUCTS, admin, draft);
            assertThat(late.statusCode()).as("late Product retry").isEqualTo(200);
            assertThat(json(late)).as("late Product retry").isEqualTo(current);
            assertThat(changeRows(api, productId)).as("late Product retry adds no history")
                    .containsExactlyElementsOf(history);

            // Category
            String name = "Retry category " + UUID.randomUUID();
            UUID id = UUID.randomUUID();
            var original = Map.of("id", id, "name", name);
            var first = api.send("POST", CATEGORIES, admin, original);
            assertThat(first.statusCode()).isEqualTo(201);
            var trimmed = api.send("POST", CATEGORIES, admin, Map.of("id", id, "name", "  " + name + "  "));
            assertThat(trimmed.statusCode()).as("category retry").isEqualTo(200);
            assertThat(json(trimmed)).as("the trimmed name replays and writes nothing").isEqualTo(json(first));
            assertError(api.send("POST", CATEGORIES, admin, Map.of("id", id, "name", name + " changed")),
                    409, "ID_CONFLICT");
            var deactivated = api.send("PUT", CATEGORIES + "/" + id, admin,
                    Map.of("name", name, "active", false, "version", 0));
            assertThat(deactivated.statusCode()).isEqualTo(200);
            var afterDeactivation = api.send("POST", CATEGORIES, admin, original);
            assertThat(afterDeactivation.statusCode()).as("late category retry").isEqualTo(200);
            assertThat(json(afterDeactivation)).as("late category retry").isEqualTo(json(deactivated));
            assertThat(api.database().single("SELECT count(*) FROM product_categories WHERE id = ?", Long.class, id))
                    .isOne();
        }
    }

    @Test
    void categoriesAreRenamedAndDeactivatedWithoutBreakingExistingProducts() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var moderator = api.actor("MODERATOR");
            var admin = api.actor("ADMIN");
            String name = "Care " + UUID.randomUUID();
            var category = api.category(moderator, name);
            var product = api.medicine(admin, UUID.fromString((String) category.get("id")));
            assertThat(find(api, admin, (String) category.get("id"))).containsEntry("productCount", 1);

            var duplicate = api.send("POST", CATEGORIES, admin,
                    Map.of("id", UUID.randomUUID(), "name", name.toUpperCase()));
            assertError(duplicate, 409, "CATEGORY_NAME_TAKEN");
            var renamedResponse = api.send("PUT", CATEGORIES + "/" + category.get("id"), moderator,
                    Map.of("name", name + " and fever", "active", true, "version", 0));
            assertThat(renamedResponse.statusCode()).isEqualTo(200);
            var renamed = json(renamedResponse);
            assertThat(renamed).containsEntry("version", 1).containsEntry("productCount", 1);
            var deactivatedResponse = api.send("PUT", CATEGORIES + "/" + category.get("id"), admin,
                    Map.of("name", name + " and fever", "active", false, "version", 1));
            assertThat(deactivatedResponse.statusCode()).isEqualTo(200);
            var deactivated = json(deactivatedResponse);
            assertThat(deactivated).containsEntry("active", false).containsEntry("productCount", 1);
            assertThat(find(api, admin, (String) category.get("id"))).isEqualTo(deactivated);
            assertThat(list(api, admin, CATEGORIES, "includeInactive=false&page=0&size=20").get("items"))
                    .isEqualTo(List.of());

            var second = api.category(moderator, "Second " + UUID.randomUUID());
            UUID secondId = UUID.fromString((String) second.get("id"));
            String secondRow = categoryRow(api, secondId);
            assertError(api.send("PUT", CATEGORIES + "/" + secondId, moderator,
                    Map.of("name", (name + " and fever").toUpperCase(), "active", true, "version", 0)),
                    409, "CATEGORY_NAME_TAKEN");
            assertThat(categoryRow(api, secondId)).as("refused rename").isEqualTo(secondRow);
            assertError(api.send("PUT", CATEGORIES + "/" + UUID.randomUUID(), moderator,
                    Map.of("name", "Nowhere", "active", true, "version", 0)), 404, "NOT_FOUND");

            var newProduct = CatalogTestApi.draft("MEDICINE", UUID.fromString((String) category.get("id")));
            var refusedCreate = api.send("POST", PRODUCTS, moderator, newProduct);
            assertThat(refusedCreate.statusCode()).isEqualTo(400);
            assertThat(json(refusedCreate)).containsEntry("code", "INVALID_REQUEST");
            var changed = api.edit(moderator, product, Map.of("description", "Kept in inactive category"));
            assertThat(changed).containsEntry("categoryId", category.get("id"))
                    .containsEntry("categoryName", name + " and fever");
            assertThat(api.get(admin, product.get("id"))).isEqualTo(changed);

            var reactivated = api.send("PUT", CATEGORIES + "/" + category.get("id"), admin,
                    Map.of("name", name + " and fever", "active", true, "version", 2));
            assertThat(reactivated.statusCode()).isEqualTo(200);
            assertThat(json(reactivated)).containsEntry("active", true).containsEntry("version", 3);
        }
    }

    @Test
    void twentyFiveCategoriesPageInCaseInsensitiveNameOrderAndValidateBounds() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            String marker = UUID.randomUUID().toString().substring(0, 8);
            List<String> expected = new ArrayList<>();
            for (int number = 25; number >= 1; number--) {
                String name = (number % 2 == 0 ? "page " : "PAGE ")
                        + marker + " " + String.format("%02d", number);
                api.category(admin, name);
                expected.addFirst(name);
            }
            List<String> names = new ArrayList<>();
            for (int page = 0; page < 3; page++) {
                var response = list(api, admin, CATEGORIES, "page=" + page + "&size=10");
                assertThat(response).containsEntry("page", page).containsEntry("size", 10)
                        .containsEntry("totalItems", 25);
                names.addAll(categoryNames(response));
                assertThat(categoryNames(response)).hasSize(page == 2 ? 5 : 10);
            }
            assertThat(names).containsExactlyElementsOf(expected);
            assertThat(categoryNames(list(api, admin, CATEGORIES, "page=3&size=10"))).isEmpty();
            for (String query : List.of("page=-1", "size=0", "size=51")) {
                var invalid = api.send("GET", CATEGORIES + "?" + query, admin, null);
                assertThat(invalid.statusCode()).isEqualTo(400);
                assertThat(json(invalid)).containsEntry("code", "INVALID_REQUEST");
            }
            assertPageLimit(api, admin, CATEGORIES);
        }
    }

    @Test
    void massAssignmentBulkBodiesAndOversizedValidJsonCannotChangeCatalog(CapturedOutput output) throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            String categoryName = "Guard " + UUID.randomUUID();
            UUID categoryId = UUID.fromString((String) api.category(admin, categoryName).get("id"));
            assertError(api.send("POST", "/api/staff/categories", admin,
                    Map.of("id", UUID.randomUUID(), "name", categoryName.toUpperCase())),
                    409, "CATEGORY_NAME_TAKEN");
            var product = api.medicine(admin, categoryId);
            String id = (String) product.get("id");
            for (String field : List.of("sellingPrice", "mrp", "price", "discount", "createdBy", "updatedBy",
                    "kind", "id")) {
                var body = CatalogTestApi.catalogBody(product, Map.of(field, "1.00"));
                assertError(api.send("PUT", "/api/staff/products/" + id, admin, body), 400, "INVALID_REQUEST");
                assertThat(api.get(admin, id)).as(field).isEqualTo(product);
            }
            var create = new LinkedHashMap<>(CatalogTestApi.draft("MEDICINE", categoryId));
            create.put("active", true);
            assertError(api.send("POST", "/api/staff/products", admin, create), 400, "INVALID_REQUEST");
            assertError(api.send("PUT", "/api/staff/products/" + id, admin,
                    List.of(CatalogTestApi.catalogBody(product, Map.of()))), 400, "INVALID_REQUEST");

            // The JSON remains otherwise valid: whitespace alone takes it past the 16 KiB request limit.
            // Four whole digits: a timestamp in a log line cannot spell this amount.
            String valid = "{\"sellingPrice\":\"7411.50\",\"mrp\":null,\"version\":0}";
            String oversized = valid.substring(0, valid.length() - 1) + " ".repeat(17 * 1024) + "}";
            assertError(api.send("PUT", "/api/staff/products/" + id + "/pricing", admin, oversized),
                    400, "INVALID_REQUEST");
            String search = "PrivateSearch" + UUID.randomUUID().toString().substring(0, 8);
            assertThat(api.send("GET", "/api/staff/products?q=" + search, admin, null).statusCode()).isEqualTo(200);
            assertThat(api.get(admin, id)).isEqualTo(product);
            assertThat(api.database().single("SELECT count(*) FROM product_changes WHERE product_id = ?",
                    Long.class, UUID.fromString(id))).isOne();
            ApiAssertions.assertOmits("captured output", output.getAll(),
                    List.of(categoryName, categoryName.toUpperCase(), (String) product.get("name"),
                            "7411.50", search, oversized));
        }
    }

    @Test
    void categoryAndHistoryQueriesRemainBoundedAsPagesAndHistoryGrow() throws Exception {
        try (var api = CatalogTestApi.start()) {
            var admin = api.actor("ADMIN");
            var categories = new ArrayList<UUID>();
            for (int i = 0; i < 5; i++) {
                categories.add(UUID.fromString((String) api.category(admin, "Query category " + i).get("id")));
            }
            Map<String, Object> first = null;
            for (int i = 0; i < 60; i++) {
                // Stable ordering makes the small page touch one category and the larger page all five.
                var draft = CatalogTestApi.draft("EQUIPMENT", categories.get(i < 5 ? 0 : 1 + (i - 5) % 4));
                draft.put("name", "Query product %02d".formatted(i));
                var created = api.createProduct(admin, draft);
                if (first == null) first = created;
            }
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            api.send("GET", "/api/staff/products?size=5", admin, null);
            statistics.clear();
            var small = api.send("GET", "/api/staff/products?size=5", admin, null);
            long smallCount = statistics.getPrepareStatementCount();
            assertThat(small.statusCode()).isEqualTo(200);
            assertThat(json(small).get("totalItems")).isEqualTo(60);
            assertThat(json(small).get("items")).asList().hasSize(5)
                    .extracting(item -> String.valueOf(((Map<?, ?>) item).get("categoryId")))
                    .containsOnly(categories.getFirst().toString());
            statistics.clear();
            var page = api.send("GET", "/api/staff/products?size=20", admin, null);
            long pageCount = statistics.getPrepareStatementCount();
            assertThat(page.statusCode()).isEqualTo(200);
            assertThat(json(page).get("items")).asList().hasSize(20)
                    .extracting(item -> String.valueOf(((Map<?, ?>) item).get("categoryId")))
                    .contains(categories.stream().map(UUID::toString).toArray(String[]::new));
            assertThat(pageCount).isPositive().isLessThanOrEqualTo(16L).isLessThanOrEqualTo(smallCount + 1);
            statistics.clear();
            api.get(admin, first.get("id"));
            long shortHistoryCount = statistics.getPrepareStatementCount();
            for (int i = 0; i < 22; i++) first = api.edit(admin, first, Map.of("requireValidation", i % 2 == 0));
            // Distinct actors prevent a first-level User cache from hiding history-username N+1 queries.
            api.database().update("""
                    WITH actors AS (
                        INSERT INTO users (id, username, mobile, email, password_hash, created_at)
                        SELECT gen_random_uuid(), 'query_actor_' || n, '019' || lpad(n::text, 8, '0'), NULL,
                            u.password_hash, now() FROM users u CROSS JOIN generate_series(1,20) n
                            WHERE u.id = ? RETURNING id)
                    INSERT INTO user_roles (user_id, role) SELECT id, 'MODERATOR' FROM actors
                    """, admin.userId());
            api.database().update("""
                    INSERT INTO product_changes (id, product_id, occurred_at, actor_user_id, change_type,
                        old_require_validation, new_require_validation)
                    SELECT gen_random_uuid(), ?, now() + row_number() OVER (ORDER BY username) * interval '1 microsecond',
                        id, 'CATALOG_UPDATED', false, false FROM users WHERE username LIKE 'query_actor_%'
                    """, UUID.fromString((String) first.get("id")));
            statistics.clear();
            var detailed = api.get(admin, first.get("id"));
            long fullHistoryCount = statistics.getPrepareStatementCount();
            assertThat(detailed.get("history")).asList().hasSize(20);
            assertThat(fullHistoryCount).isLessThanOrEqualTo(18L).isLessThanOrEqualTo(shortHistoryCount + 1);
            statistics.clear();
            first = api.price(admin, first, "11.50", "12.00");
            long pricingCount = statistics.getPrepareStatementCount();
            assertThat(first).containsEntry("sellingPrice", "11.50");
            assertThat(pricingCount).isLessThanOrEqualTo(24L);
            statistics.clear();
            var categoryPage = api.send("GET", "/api/staff/categories?size=50", admin, null);
            long categoriesCount = statistics.getPrepareStatementCount();
            assertThat(categoryPage.statusCode()).isEqualTo(200);
            assertThat(categoriesCount).isPositive().isLessThanOrEqualTo(16L);
            statistics.clear();
            api.category(admin, "Measured new category");
            long categoryCreateCount = statistics.getPrepareStatementCount();
            assertThat(categoryCreateCount).isPositive().isLessThanOrEqualTo(16L);
            statistics.clear();
            var categoryUpdate = api.send("PUT", "/api/staff/categories/" + categories.getFirst(), admin,
                    Map.of("name", "Measured renamed category", "active", true, "version", 0));
            long categoryUpdateCount = statistics.getPrepareStatementCount();
            assertThat(categoryUpdate.statusCode()).isEqualTo(200);
            assertThat(categoryUpdateCount).isPositive().isLessThanOrEqualTo(16L);
            statistics.clear();
            api.equipment(admin, categories.getFirst());
            long productCreateCount = statistics.getPrepareStatementCount();
            assertThat(productCreateCount).isPositive().isLessThanOrEqualTo(24L);
            statistics.clear();
            first = api.edit(admin, first, Map.of("name", "Measured catalog update"));
            long catalogUpdateCount = statistics.getPrepareStatementCount();
            assertThat(first).containsEntry("name", "Measured catalog update");
            assertThat(catalogUpdateCount).isPositive().isLessThanOrEqualTo(24L);
            System.out.printf("Catalog query counts: page5=%d page20=%d detail1=%d detail20=%d pricing=%d "
                            + "categories=%d categoryCreate=%d categoryUpdate=%d productCreate=%d catalogUpdate=%d%n",
                    smallCount, pageCount, shortHistoryCount, fullHistoryCount, pricingCount, categoriesCount,
                    categoryCreateCount, categoryUpdateCount, productCreateCount, catalogUpdateCount);
        }
    }

    /** The last page number whose offset still fits an int, and the first one that does not. */
    private static void assertPageLimit(CatalogTestApi api, CatalogTestApi.Actor actor, String route)
            throws Exception {
        var beyond = api.send("GET", route + "?page=107374183&size=20", actor, null);
        assertError(beyond, 400, "INVALID_REQUEST");
        assertThat(beyond.headers().firstValue("Cache-Control")).contains("no-store");
        var largest = api.send("GET", route + "?page=107374182&size=20", actor, null);
        assertThat(largest.statusCode()).isEqualTo(200);
        assertThat(json(largest).get("items")).asList().isEmpty();
        assertThat(largest.headers().firstValue("Cache-Control")).contains("no-store");
    }

    private static void refusedDelete(CatalogTestApi api, String sql, UUID id) {
        assertThatThrownBy(() -> api.database().update(sql, id)).as(sql).isInstanceOf(SQLException.class)
                .satisfies(error -> assertThat(((SQLException) error).getSQLState()).isEqualTo("23001"));
    }

    /** Every column of every history row of one Product. */
    private static List<String> changeRows(CatalogTestApi api, UUID productId) throws SQLException {
        return api.database().query("SELECT r::text FROM product_changes r WHERE product_id = ? "
                + "ORDER BY occurred_at, id", result -> result.getString(1), productId);
    }

    private static String categoryRow(CatalogTestApi api, UUID id) throws SQLException {
        return api.database().single("SELECT r::text FROM product_categories r WHERE id = ?", String.class, id);
    }

    private static Map<String, Object> list(CatalogTestApi api, CatalogTestApi.Actor actor, String route,
                                            String query) throws Exception {
        var response = api.send("GET", route + "?" + query, actor, null);
        assertThat(response.statusCode()).isEqualTo(200);
        return json(response);
    }

    private static Map<String, Object> find(CatalogTestApi api, CatalogTestApi.Actor actor, String id)
            throws Exception {
        for (int page = 0; page < 10; page++) {
            var listed = list(api, actor, CATEGORIES, "page=" + page + "&size=50");
            for (var category : items(listed)) if (id.equals(category.get("id"))) return category;
            if ((page + 1) * 50 >= ((Number) listed.get("totalItems")).intValue()) break;
        }
        throw new AssertionError("Category not listed");
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> history(Map<String, Object> product) {
        return (List<Map<String, Object>>) product.get("history");
    }

    private static List<String> changeTypes(Map<String, Object> product) {
        return history(product).stream().map(row -> (String) row.get("changeType")).toList();
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> items(Map<String, Object> page) {
        return (List<Map<String, Object>>) page.get("items");
    }

    private static List<String> itemIds(Map<String, Object> page) {
        return items(page).stream().map(item -> (String) item.get("id")).toList();
    }

    private static List<String> categoryNames(Map<String, Object> page) {
        return items(page).stream().map(category -> (String) category.get("name")).toList();
    }
}
