package bd.mediwish.catalog;

import bd.mediwish.testsupport.Migrations;
import bd.mediwish.testsupport.OrderRows;
import bd.mediwish.testsupport.TestDatabase;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.UUID;

import static bd.mediwish.testsupport.Migrations.refused;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * What the database refuses for the catalog and the rows that point at it: Products, images, Discounts, imports, carts
 * and the Most Sold list. No application is started; all tests share one migrated schema and create their own rows.
 */
@Tag("integration")
@Tag("regression")
@Tag("migration")
class CatalogMigrationIT {
    private static final String HASH = "a".repeat(64);

    private static TestDatabase db;

    @BeforeAll
    static void migrateTheSharedSchema() throws Exception {
        db = TestDatabase.create();
        Migrations.applyAll(db);
    }

    @AfterAll
    static void dropTheSharedSchema() throws SQLException {
        if (db != null) db.close();
    }

    @Test
    void productConstraintsRefuseInvalidRows() throws Exception {
        UUID product = product(category());
        var softly = new SoftAssertions();
        refusedChanges(softly, "products", product,
                "kind = 'UNKNOWN'", "ck_products_kind",
                "generic_name = NULL", "ck_products_medicine_fields",
                "dosage_form = NULL", "ck_products_medicine_fields",
                "kind = 'EQUIPMENT'", "ck_products_equipment_fields",
                "selling_price = -1", "ck_products_selling_price_positive",
                "selling_price = 0", "ck_products_selling_price_positive",
                "selling_price = 2.01, mrp = 2.00", "ck_products_price_le_mrp",
                "active = TRUE", "ck_products_active_priced",
                "mrp = 1.00", "ck_products_mrp_needs_price",
                "selling_price = 'NaN', active = TRUE", "ck_products_selling_price_finite",
                "selling_price = 1.00, mrp = 'NaN'", "ck_products_mrp_finite");
        // A zero MRP also breaks price <= MRP, so the positive-MRP check is read by its definition as well.
        softly.assertThat(db.single("SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                        + "WHERE conname = 'ck_products_mrp_positive' AND connamespace = ?::regnamespace",
                String.class, db.schema())).as("the positive-MRP check").contains("mrp >");
        refused(softly, "a zero MRP", () -> update("products", product, "selling_price = 1.00, mrp = 0"),
                "23514", "ck_products_");
        refused(softly, "a price with 8 whole digits", () -> update("products", product, "selling_price = 10000000.00"),
                "22003", null);
        for (String type : new String[] {"UNKNOWN", "DISCOUNT_STARTED", "DISCOUNT_ENDED"}) {
            refused(softly, "a stored Product change " + type, () -> db.update("INSERT INTO product_changes "
                            + "(id, product_id, occurred_at, change_type) VALUES (?, ?, now(), ?)", UUID.randomUUID(),
                    product, type), "23514", "ck_product_changes_type");
        }

        softly.assertThat(update("products", product, "selling_price = 9999999.99, mrp = 9999999.99"))
                .as("the highest price and MRP").isOne();
        softly.assertThat(db.single("SELECT selling_price FROM products WHERE id = ?", BigDecimal.class, product))
                .as("the stored price").isEqualByComparingTo("9999999.99");
        softly.assertThat(db.single("SELECT mrp FROM products WHERE id = ?", BigDecimal.class, product))
                .as("the stored MRP").isEqualByComparingTo("9999999.99");

        softly.assertThat(db.query("SELECT table_name || '.' || column_name || ' ' || data_type || ' ' "
                        + "|| numeric_precision || ',' || numeric_scale FROM information_schema.columns "
                        + "WHERE table_schema = ? AND table_name IN ('products', 'product_changes') "
                        + "AND column_name ~ '(price|mrp)$' ORDER BY 1", row -> row.getString(1), db.schema()))
                .as("money is stored exactly").containsExactly("product_changes.new_mrp numeric 9,2",
                        "product_changes.new_selling_price numeric 9,2", "product_changes.old_mrp numeric 9,2",
                        "product_changes.old_selling_price numeric 9,2", "products.mrp numeric 9,2",
                        "products.selling_price numeric 9,2");
        softly.assertThat(db.query("SELECT table_name || '.' || column_name FROM information_schema.columns "
                        + "WHERE table_schema = ? AND table_name IN ('product_categories', 'products', "
                        + "'product_changes') AND data_type IN ('real', 'double precision')", row -> row.getString(1),
                db.schema())).as("no floating-point column in the catalog").isEmpty();
        softly.assertThat(db.query("SELECT table_name FROM information_schema.tables WHERE table_schema = ?",
                        row -> row.getString(1), db.schema())).as("no stock or inventory table")
                .contains("products").noneMatch(table -> table.matches(".*(stock|inventory).*"));
        softly.assertAll();
    }

    @Test
    void imageConstraintsRefuseInvalidRows() throws Exception {
        UUID product = product(category()), image = image(product, 0);
        var softly = new SoftAssertions();
        refusedChanges(softly, "product_images", image,
                "byte_size = 0", "ck_product_images_byte_size",
                "byte_size = 3145729", "ck_product_images_byte_size",
                "width = 0", "ck_product_images_dimensions",
                "width = 4097", "ck_product_images_dimensions",
                "height = 0", "ck_product_images_dimensions",
                "alt_text = ''", "ck_product_images_alt_text",
                "alt_text = ' padded '", "ck_product_images_alt_text",
                "display_order = 8", "ck_product_images_display_order",
                "version = -1", "ck_product_images_version",
                "sha256 = 'invalid'", "ck_product_images_sha256",
                "object_key = 'products/other/object.png'", "ck_product_images_key_owner",
                "content_type = 'image/svg+xml'", "ck_product_images_content_type");
        refused(softly, "a second image at one position", () -> image(product, 0), "23505", "uk_product_images_order");
        // The key names its own image, so only without that check can two images reach one key; rolled back.
        refused(softly, "a repeated object key", () -> {
            try (var connection = db.connect(); var statement = connection.createStatement()) {
                connection.setAutoCommit(false);
                try {
                    statement.execute("ALTER TABLE product_images DROP CONSTRAINT ck_product_images_key_owner");
                    statement.execute("INSERT INTO product_images(id, product_id, object_key, content_type, byte_size, "
                            + "width, height, sha256, display_order, created_at, updated_at) SELECT gen_random_uuid(), "
                            + "product_id, object_key, content_type, 1, 1, 1, sha256, 1, now(), now() "
                            + "FROM product_images WHERE id = '" + image + "'");
                } finally {
                    connection.rollback();
                }
            }
        }, "23505", "uk_product_images_object_key");

        String retire = "INSERT INTO retired_product_image_ids(id, retired_at) VALUES (?, now())";
        UUID retired = UUID.randomUUID();
        softly.assertThat(db.update(retire, retired)).as("a retired id").isOne();
        refused(softly, "a repeated retired id", () -> db.update(retire, retired),
                "23505", "retired_product_image_ids_pkey");
        softly.assertThat(db.query("SELECT table_name || '.' || column_name FROM information_schema.columns "
                        + "WHERE table_schema = ? AND table_name IN ('product_images', 'retired_product_image_ids') "
                        + "AND udt_name IN ('bytea', 'oid')", row -> row.getString(1), db.schema()))
                .as("no picture bytes in the database").isEmpty();
        softly.assertAll();
    }

    @Test
    void discountConstraintsRefuseInvalidRows() throws Exception {
        UUID category = category(), product = product(category);
        UUID discount = discount("PRODUCT", product);
        var softly = new SoftAssertions();
        refusedChanges(softly, "discounts", discount,
                "category_id = '" + category + "'", "ck_discounts_target",
                "product_id = NULL", "ck_discounts_target",
                // An unknown target type also breaks the target-shape check; PostgreSQL may report either.
                "target_type = 'UNKNOWN'", "ck_discounts_target",
                "kind = 'UNKNOWN'", "ck_discounts_kind",
                "amount = 1", "ck_discounts_value",
                "percent = NULL", "ck_discounts_value",
                // In-range fractions separate the whole-number rule from the 1 to 99 range.
                "percent = 0", "ck_discounts_percent_range",
                "percent = 1.50", "ck_discounts_percent_range",
                "percent = 98.50", "ck_discounts_percent_range",
                "percent = 99.50", "ck_discounts_percent_range",
                "percent = 'NaN'", "ck_discounts_percent_range",
                "ends_on = starts_on - 1", "ck_discounts_dates");
        for (int percent : new int[] {1, 99}) {
            softly.assertThat(update("discounts", discount, "percent = " + percent)).as("%s percent", percent).isOne();
        }
        refused(softly, "100 percent", () -> update("discounts", discount, "percent = 100"), "22003", null);

        softly.assertThat(update("discounts", discount, "kind = 'FLAT', percent = NULL, amount = 0.01"))
                .as("the lowest flat amount").isOne();
        refusedChanges(softly, "discounts", discount,
                "amount = 0", "ck_discounts_amount_range",
                "amount = -0.01", "ck_discounts_amount_range",
                "amount = 'NaN'", "ck_discounts_amount_range");
        softly.assertThat(update("discounts", discount, "amount = 9999999.99")).as("the highest flat amount").isOne();
        refused(softly, "an amount with 8 whole digits", () -> update("discounts", discount, "amount = 10000000"),
                "22003", null);
        refused(softly, "an unknown Discount change type", () -> discountChange(discount, "DELETED"),
                "23514", "ck_discount_changes_type");

        softly.assertThat(db.query("SELECT column_name || ' ' || data_type || ' ' || is_nullable "
                        + "FROM information_schema.columns WHERE table_schema = ? AND table_name = 'discounts' "
                        + "AND column_name = 'version'", row -> row.getString(1), db.schema()))
                .containsExactly("version bigint NO");
        softly.assertThat(db.query("SELECT column_name || ' ' || data_type FROM information_schema.columns "
                        + "WHERE table_schema = ? AND table_name = 'discounts' "
                        + "AND column_name IN ('starts_on', 'ended_at') ORDER BY 1", row -> row.getString(1), db.schema()))
                .containsExactly("ended_at timestamp with time zone", "starts_on date");
        softly.assertThat(db.query("SELECT column_name FROM information_schema.columns WHERE table_schema = ? "
                        + "AND table_name = 'discounts' ORDER BY column_name COLLATE \"C\"", row -> row.getString(1),
                db.schema())).as("the columns of discounts").containsExactly("amount", "category_id", "created_at",
                "created_by", "ended_at", "ends_on", "id", "kind", "percent", "product_id", "starts_on",
                "target_type", "updated_at", "updated_by", "version");
        softly.assertThat(db.query("SELECT table_name || '.' || column_name || ' ' || numeric_precision || ',' "
                        + "|| numeric_scale FROM information_schema.columns WHERE table_schema = ? "
                        + "AND table_name IN ('discounts', 'discount_changes') "
                        + "AND column_name IN ('amount', 'percent') ORDER BY 1", row -> row.getString(1), db.schema()))
                .containsExactly("discount_changes.amount 9,2", "discount_changes.percent 4,2",
                        "discounts.amount 9,2", "discounts.percent 4,2");
        String index = "SELECT indexdef FROM pg_indexes WHERE schemaname = ? AND indexname = ?";
        for (String name : new String[] {"ix_discounts_starts", "ix_discount_changes_discount"}) {
            softly.assertThat(db.query(index, row -> row.getString(1), db.schema(), name)).as(name).hasSize(1);
        }
        softly.assertThat(db.query(index, row -> row.getString(1), db.schema(), "ix_discounts_product"))
                .as("ix_discounts_product").singleElement().asString().endsWith("WHERE (product_id IS NOT NULL)");
        softly.assertThat(db.query(index, row -> row.getString(1), db.schema(), "ix_discounts_category"))
                .as("ix_discounts_category").singleElement().asString().endsWith("WHERE (category_id IS NOT NULL)");
        softly.assertAll();
    }

    @Test
    void importConstraintsRefuseInvalidRows() throws Exception {
        var softly = new SoftAssertions();
        softly.assertThat(db.query("SELECT column_name || ' ' || data_type FROM information_schema.columns "
                        + "WHERE table_schema = ? AND table_name = 'catalog_imports' ORDER BY ordinal_position",
                row -> row.getString(1), db.schema())).as("no file name or cell value is stored").containsExactly(
                "id uuid", "file_sha256 character", "occurred_at timestamp with time zone", "actor_user_id uuid",
                "created_count integer", "updated_count integer", "unchanged_count integer",
                "price_cells_ignored integer", "request_id character varying", "derived_cells_ignored integer");

        UUID first = imported(softly, "an import that created nothing", HASH, 0);
        imported(softly, "the same file again, creating nothing", HASH, 0);
        refusedChanges(softly, "catalog_imports", first,
                "file_sha256 = '" + "A".repeat(64) + "'", "ck_catalog_imports_sha256",
                "file_sha256 = '" + "g".repeat(64) + "'", "ck_catalog_imports_sha256",
                "created_count = -1", "ck_catalog_imports_counts",
                "updated_count = 1001", "ck_catalog_imports_counts",
                "unchanged_count = 1001", "ck_catalog_imports_counts",
                "price_cells_ignored = -1", "ck_catalog_imports_counts",
                "derived_cells_ignored = -1", "ck_catalog_imports_derived_cells",
                "derived_cells_ignored = 1001", "ck_catalog_imports_derived_cells");
        softly.assertThat(update("catalog_imports", first, "derived_cells_ignored = 1000"))
                .as("1000 derived cells").isOne();

        softly.assertThat(update("catalog_imports", first, "created_count = 1"))
                .as("the file's one creating import").isOne();
        refused(softly, "a second import of the file that created Products",
                () -> db.update("INSERT INTO catalog_imports(id, file_sha256, occurred_at, created_count) "
                        + "VALUES (?, ?, now(), 1)", UUID.randomUUID(), HASH),
                "23505", "uk_catalog_imports_creating_file");
        imported(softly, "the same file, creating nothing", HASH, 0);
        imported(softly, "another file that created Products", "b".repeat(64), 1);
        softly.assertAll();
    }

    @Test
    void cartAndMostSoldConstraintsRefuseInvalidRows() throws Exception {
        UUID category = category(), product = product(category), other = product(category);
        UUID first = OrderRows.user(db, "CUSTOMER"), second = OrderRows.user(db, "CUSTOMER");
        var softly = new SoftAssertions();
        softly.assertThat(line(first, product, 1, 1, null)).as("quantity 1, no seen price").isOne();
        softly.assertThat(line(second, product, 99, 1, "0.01")).as("quantity 99, seen price 0.01").isOne();
        refused(softly, "quantity 0", () -> line(first, other, 0, 2, null), "23514", "ck_cart_lines_quantity");
        refused(softly, "quantity 100", () -> line(first, other, 100, 2, null), "23514", "ck_cart_lines_quantity");
        refused(softly, "one Product twice", () -> line(first, product, 2, 2, null), "23505", "pk_cart_lines");
        refused(softly, "one position twice", () -> line(first, other, 2, 1, null), "23505", "uk_cart_lines_position");
        refused(softly, "seen price 0.00", () -> line(first, other, 2, 2, "0.00"),
                "23514", "ck_cart_lines_seen_price");
        refused(softly, "seen price 10000000.00", () -> line(first, other, 2, 2, "10000000.00"), "22003", null);
        refused(softly, "a line of an unknown User", () -> line(UUID.randomUUID(), other, 1, 1, null),
                "23503", "fk_cart_lines_user");
        refused(softly, "a line with an unknown Product", () -> line(first, UUID.randomUUID(), 1, 2, null),
                "23503", "fk_cart_lines_product");
        refused(softly, "a line without a quantity",
                () -> db.update("UPDATE cart_lines SET quantity = NULL WHERE user_id = ?", first),
                "23502", "quantity");

        UUID merge = UUID.randomUUID();
        softly.assertThat(merge(first, merge, "{\"merged\":[]}")).as("a merge").isOne();
        softly.assertThat(merge(second, merge, "{\"merged\":[]}")).as("the same merge id for another User").isOne();
        refused(softly, "a repeated merge", () -> merge(first, merge, "{}"), "23505", "pk_cart_merges");
        refused(softly, "a merge of an unknown User", () -> merge(UUID.randomUUID(), UUID.randomUUID(), "{}"),
                "23503", "fk_cart_merges_user");
        refused(softly, "a merge outcome that is not JSON", () -> merge(first, UUID.randomUUID(), "not json"),
                "22P02", null);
        refused(softly, "a merge without an outcome", () -> merge(first, UUID.randomUUID(), null),
                "23502", "outcome");

        String sold = "INSERT INTO most_sold_products (product_id, units) VALUES (?, ?)";
        for (int units : new int[] {0, -3}) {
            refused(softly, units + " units", () -> db.update(sold, product, units),
                    "23514", "ck_most_sold_products_units");
        }
        softly.assertThat(db.update(sold, product, 5)).as("5 units").isOne();
        refused(softly, "one Product ranked twice", () -> db.update(sold, product, 6),
                "23505", "most_sold_products_pkey");
        refused(softly, "units changed to 0",
                () -> db.update("UPDATE most_sold_products SET units = 0 WHERE product_id = ?", product),
                "23514", "ck_most_sold_products_units");
        softly.assertThat(db.single("SELECT units FROM most_sold_products WHERE product_id = ?", Long.class, product))
                .as("the stored units").isEqualTo(5);
        softly.assertAll();
    }

    @Test
    void historyBlocksDeletingWhatItDescribes() throws Exception {
        UUID category = category(), discounted = product(category), pictured = product(category);
        UUID discount = discount("PRODUCT", discounted);
        image(pictured, 0);
        // No Product is in this Category: its refusal comes from the Discount's key and not from a Product's.
        UUID empty = category();
        UUID categoryDiscount = discount("CATEGORY", empty);
        var softly = new SoftAssertions();
        softly.assertThat(discountChange(discount, "CREATED")).as("the Discount's history").isOne();

        refused(softly, "deleting a Product with a Discount",
                () -> db.update("DELETE FROM products WHERE id = ?", discounted),
                "23001", "discounts_product_id_fkey");
        refused(softly, "deleting a Product with an image",
                () -> db.update("DELETE FROM products WHERE id = ?", pictured),
                "23001", "product_images_product_id_fkey");
        refused(softly, "deleting a Category with a Discount",
                () -> db.update("DELETE FROM product_categories WHERE id = ?", empty),
                "23001", "discounts_category_id_fkey");
        refused(softly, "deleting a Discount with history",
                () -> db.update("DELETE FROM discounts WHERE id = ?", discount),
                "23001", "discount_changes_discount_id_fkey");

        db.update("DELETE FROM discounts WHERE id = ?", categoryDiscount);
        softly.assertThat(db.update("DELETE FROM product_categories WHERE id = ?", empty))
                .as("the Category after its Discount is gone").isOne();
        softly.assertAll();
    }

    /** Each pair is an assignment and the check constraint that refuses it on this row. */
    private static void refusedChanges(SoftAssertions softly, String table, UUID id, String... pairs) {
        for (int i = 0; i < pairs.length; i += 2) {
            String change = pairs[i];
            refused(softly, table + " with " + change, () -> update(table, id, change), "23514", pairs[i + 1]);
        }
    }

    private static int update(String table, UUID id, String change) throws SQLException {
        return db.update("UPDATE " + table + " SET " + change + " WHERE id = ?", id);
    }

    private static UUID category() throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO product_categories(id, name, created_at, updated_at) VALUES (?, ?, now(), now())",
                id, "Migration category " + id);
        return id;
    }

    /** An unpriced, inactive Medicine. */
    private static UUID product(UUID category) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO products(id, kind, name, generic_name, dosage_form, sale_unit, category_id, "
                + "created_at, updated_at) VALUES (?, 'MEDICINE', 'Synthetic medicine', 'Synthetic generic', "
                + "'Tablet', 'Strip', ?, now(), now())", id, category);
        return id;
    }

    private static UUID image(UUID product, int position) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO product_images(id, product_id, object_key, content_type, byte_size, width, height, "
                + "sha256, display_order, created_at, updated_at) VALUES (?, ?, ?, 'image/png', 1, 1, 1, ?, ?, now(), "
                + "now())", id, product, "products/" + product + "/" + id + ".png", HASH, position);
        return id;
    }

    /** A 10 percent Discount on a Product or a Category. */
    private static UUID discount(String targetType, UUID target) throws SQLException {
        UUID id = UUID.randomUUID();
        db.update("INSERT INTO discounts(id, target_type, " + targetType.toLowerCase() + "_id, kind, percent, "
                + "starts_on, created_at, updated_at) VALUES (?, ?, ?, 'PERCENTAGE', 10, DATE '2026-01-15', now(), "
                + "now())", id, targetType, target);
        return id;
    }

    private static int discountChange(UUID discount, String type) throws SQLException {
        return db.update("INSERT INTO discount_changes(id, discount_id, occurred_at, change_type, kind, amount, "
                + "starts_on) VALUES (?, ?, now(), ?, 'FLAT', 9999999.99, DATE '2026-01-15')", UUID.randomUUID(),
                discount, type);
    }

    private static UUID imported(SoftAssertions softly, String label, String hash, int created) throws SQLException {
        UUID id = UUID.randomUUID();
        softly.assertThat(db.update("INSERT INTO catalog_imports(id, file_sha256, occurred_at, created_count) "
                + "VALUES (?, ?, now(), ?)", id, hash, created)).as(label).isOne();
        return id;
    }

    private static int line(UUID user, UUID product, int quantity, int position, String seen) throws SQLException {
        return db.update("INSERT INTO cart_lines(user_id, product_id, quantity, position, seen_price, created_at, "
                + "updated_at) VALUES (?, ?, ?, ?, CAST(? AS numeric), now(), now())", user, product, quantity,
                position, seen);
    }

    private static int merge(UUID user, UUID merge, String outcome) throws SQLException {
        return db.update("INSERT INTO cart_merges(user_id, merge_id, outcome, applied_at) "
                + "VALUES (?, ?, CAST(? AS jsonb), now())", user, merge, outcome);
    }
}
