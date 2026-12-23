package bd.mediwish.catalog;

import bd.mediwish.catalog.CatalogImportReport.Problem;
import bd.mediwish.catalog.CatalogImportRules.Outcome;
import bd.mediwish.catalog.CatalogImportRules.RowInput;
import bd.mediwish.catalog.CatalogImportRules.RowOutcome;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.params.provider.Arguments.arguments;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The case table of the Ticket 21 plan (T2); each case fails when its rule is removed. */
class CatalogImportRulesTest {
    private static final UUID PAIN = UUID.fromString("2a1f6c4e-0000-4000-8000-000000000001");
    private static final UUID FEVER = UUID.fromString("2a1f6c4e-0000-4000-8000-000000000002");
    private static final UUID OLD = UUID.fromString("2a1f6c4e-0000-4000-8000-000000000003");
    private static final UUID PRODUCT = UUID.fromString("7b0c1d2e-0000-4000-8000-000000000010");
    private static final Map<String, UUID> ACTIVE = Map.of("pain", PAIN, "fever", FEVER);

    // 1, 2; U-I2
    @Test
    void headersMayComeInAnyOrderAndCaseWithSomeDerivedColumns() {
        var reversed = new ArrayList<>(CatalogImportRules.COLUMNS.reversed().stream()
                .map(name -> ImportSheet.Cell.text("  " + name.toUpperCase() + " ")).toList());
        reversed.add(ImportSheet.Cell.MISSING);

        assertThat(CatalogImportRules.columns(reversed))
                .containsEntry("id", 14).containsEntry("mrp", 0).hasSize(15);

        var derivedFirst = new ArrayList<>(List.of("DERIVED.EffectivePrice", " derived.DISCOUNTKIND "));
        derivedFirst.addAll(CatalogImportRules.COLUMNS);

        assertThat(CatalogImportRules.columns(cells(derivedFirst)))
                .containsEntry("derived.effectivePrice", 0).containsEntry("derived.discountKind", 1)
                .containsEntry("id", 2).hasSize(17);
    }

    /** U-I3, with the complete 20-column header as its positive control. */
    @Test
    void aMissingRepeatedOrExtraHeaderRefusesTheFile() {
        var columns = CatalogImportRules.COLUMNS;
        var complete = new ArrayList<>(columns);
        complete.addAll(CatalogImportRules.DERIVED_COLUMNS);
        assertThat(CatalogImportRules.columns(cells(complete))).hasSize(20);

        assertRefusedHeader("missing mrp", cells(columns.subList(0, 14)));
        assertRefusedHeader("a repeat in place of mrp", cells(with(columns.subList(0, 14), "name")));
        // every column present and one repeated: only the repeat check refuses it, not the column count
        assertRefusedHeader("a repeated template column", cells(with(columns, "NAME")));
        assertRefusedHeader("an unknown column", cells(with(columns, "effectivePrice")));
        for (String stray : List.of("derived.effectivePrice", "DERIVED.EFFECTIVEPRICE", "derived.foo", "derived.",
                "effectivePrice", "appliedDiscount")) {
            assertRefusedHeader(stray, cells(with(complete, stray)));
        }
        var blank = new ArrayList<>(cells(columns));
        blank.add(1, ImportSheet.Cell.MISSING);
        assertRefusedHeader("a blank header between two columns", blank);
    }

    /** U-I7 for the derived columns, with the same row without the stray value as its positive control. */
    @Test
    void aValueUnderNoHeaderIsAnExtraColumnAndAHeaderOnlyFileIsInvalid() {
        var header = cells(CatalogImportRules.COLUMNS);
        var data = new ArrayList<>(cells(values(medicine())));
        data.add(ImportSheet.Cell.MISSING);
        data.add(ImportSheet.Cell.text("1.00"));
        assertThatThrownBy(() -> CatalogImportRules.parse(new ImportSheet(List.of(header, data), List.of(1, 2))))
                .isInstanceOf(ImportColumnsInvalidException.class);
        assertThatThrownBy(() -> CatalogImportRules.parse(new ImportSheet(List.of(header), List.of(1))))
                .isInstanceOf(InvalidImportFileException.class);
        assertThatThrownBy(() -> CatalogImportRules.parse(new ImportSheet(List.of(), List.of())))
                .isInstanceOf(InvalidImportFileException.class);

        var shortRow = new ArrayList<>(cells(values(medicine())).subList(0, CatalogImportRules.ACTIVE));
        shortRow.set(CatalogImportRules.NAME, ImportSheet.Cell.MISSING);
        var parsed = CatalogImportRules.parse(new ImportSheet(List.of(header, shortRow), List.of(1, 2))).getFirst();
        // a cell the file leaves out, in the middle of a row, stays missing
        assertThat(parsed.cells().get(CatalogImportRules.NAME)).isEqualTo(ImportSheet.Cell.MISSING);
        assertThat(parsed.text(CatalogImportRules.REQUIRE_VALIDATION)).isEqualTo("false");
        assertThat(parsed.cells().subList(CatalogImportRules.ACTIVE, 15)).hasSize(3)
                .allMatch(ImportSheet.Cell::blank);

        var exportHeader = new ArrayList<>(header);
        exportHeader.addAll(cells(CatalogImportRules.DERIVED_COLUMNS));
        var exportRow = new ArrayList<>(cells(values(medicine())));
        exportRow.addAll(cells(List.of("", "", "", "", "")));
        assertThat(CatalogImportRules.parse(new ImportSheet(List.of(exportHeader, exportRow), List.of(1, 2))))
                .hasSize(1);
        exportRow.add(ImportSheet.Cell.text("1.00"));
        assertThatThrownBy(() -> CatalogImportRules.parse(
                new ImportSheet(List.of(exportHeader, exportRow), List.of(1, 2))))
                .isInstanceOf(ImportColumnsInvalidException.class);
    }

    // 3, 7
    @Test
    void aValidMedicineCreateRowForAModeratorIsTrimmedAndInactive() {
        var values = medicine();
        values.put("name", "  Napa 500  ");
        values.put("kind", "medicine");
        values.put("requireValidation", "TRUE");
        values.put("category", "FEVER");

        var outcome = evaluate(values, null, false);

        assertThat(outcome.outcome()).isEqualTo(Outcome.CREATE);
        assertThat(outcome.kind()).isEqualTo(ProductKind.MEDICINE);
        assertThat(outcome.fields().name()).isEqualTo("Napa 500");
        assertThat(outcome.fields().requireValidation()).isTrue();
        assertThat(outcome.fields().categoryId()).isEqualTo(FEVER);
        assertThat(outcome.fields().active()).isFalse();
        assertThat(outcome.pricing()).isFalse();
        assertThat(outcome.problems()).isEmpty();
    }

    /** Changes to a valid medicine create row, who imports it, and its problems; none means it is a create. */
    static Stream<Arguments> createRows() {
        var equipment = Map.of("kind", "EQUIPMENT", "genericName", "", "dosageForm", "");
        return Stream.of(
                createRow("a version", Map.of("version", "0"), true, "version:INVALID"),
                createRow("medicine without a generic name", Map.of("genericName", ""), false,
                        "genericName:REQUIRED"),
                createRow("medicine without a dosage form", Map.of("dosageForm", ""), false, "dosageForm:REQUIRED"),
                createRow("equipment with a dosage form", Map.of("kind", "EQUIPMENT", "genericName", ""), false,
                        "dosageForm:INVALID"),
                createRow("equipment with a generic name", Map.of("kind", "EQUIPMENT", "dosageForm", ""), false,
                        "genericName:INVALID"),
                createRow("equipment without either", equipment, false),
                createRow("a blank kind", Map.of("kind", ""), false, "kind:REQUIRED"),
                createRow("an unknown kind without medicine fields",
                        Map.of("kind", "DEVICE", "genericName", "", "dosageForm", ""), false, "kind:INVALID"),
                createRow("a name of 160", Map.of("name", "n".repeat(160)), false),
                createRow("a name of 161", Map.of("name", "n".repeat(161)), false, "name:INVALID"),
                createRow("texts one too long", Map.of("brandName", "b".repeat(121), "genericName", "g".repeat(201),
                        "dosageForm", "d".repeat(121), "manufacturer", "m".repeat(121)), false,
                        "brandName:INVALID", "genericName:INVALID", "dosageForm:INVALID", "manufacturer:INVALID"),
                createRow("a control character", Map.of("saleUnit", "Str\u0001ip"), false, "saleUnit:INVALID"),
                createRow("a line break in the description", Map.of("description", "Line one\nLine two"), false),
                createRow("a boolean of yes", Map.of("requireValidation", "yes"), false, "requireValidation:INVALID"),
                createRow("an unknown category", Map.of("category", "Nowhere"), false, "category:UNKNOWN_CATEGORY"),
                createRow("an inactive category", Map.of("category", "Old category"), false,
                        "category:UNKNOWN_CATEGORY"),
                createRow("an MRP without a price", Map.of("mrp", "12.00"), true, "mrp:MRP_NEEDS_PRICE"),
                createRow("a price above the MRP", Map.of("sellingPrice", "13.00", "mrp", "12.00"), true,
                        "mrp:PRICE_ABOVE_MRP"),
                createRow("the largest price", Map.of("sellingPrice", "9999999.99"), true),
                createRow("a price with three decimals", Map.of("sellingPrice", "1.234"), true,
                        "sellingPrice:INVALID"),
                createRow("a negative price is not a formula", Map.of("sellingPrice", "-5"), true,
                        "sellingPrice:INVALID"),
                createRow("an active row with a bad price", Map.of("active", "true", "sellingPrice", "abc"), true,
                        "sellingPrice:INVALID"));
    }

    private static Arguments createRow(String label, Map<String, String> changes, boolean admin, String... expected) {
        return arguments(label, changes, admin, List.of(expected));
    }

    // 4, 5, 6, 8, 9, 20, 21, 25
    @ParameterizedTest(name = "{0}")
    @MethodSource("createRows")
    void aCreateRowReportsEachProblemOnItsColumn(String label, Map<String, String> changes, boolean admin,
                                                 List<String> expected) {
        var values = medicine();
        values.putAll(changes);

        var outcome = evaluate(values, null, admin);

        assertThat(problems(outcome)).containsExactlyElementsOf(expected);
        if (expected.isEmpty()) {
            assertThat(outcome.outcome()).isEqualTo(Outcome.CREATE);
            if (changes.containsKey("sellingPrice")) {
                assertThat(outcome.price()).hasToString(changes.get("sellingPrice"));
            }
        }
    }

    // 10
    @Test
    void anUpdateRowMayKeepItsCurrentInactiveCategory() {
        var product = stored(null, null);
        var values = update(product);
        values.put("category", "old CATEGORY");
        values.put("name", "Napa Extra");

        var outcome = evaluate(values, product, false);

        assertThat(outcome.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(outcome.fields().categoryId()).isEqualTo(OLD);
    }

    // 11, 12
    @Test
    void anOldVersionIsStaleOnlyWhenTheRowChangesSomething() {
        var product = stored(null, null);
        var values = update(product);
        values.put("version", "4");
        values.put("name", "Napa Extra");

        assertThat(problems(evaluate(values, product, false))).containsExactly("version:STALE");
        values.put("version", "5");
        assertThat(evaluate(values, product, false).outcome()).isEqualTo(Outcome.UPDATE);

        values.put("version", "0");
        values.put("name", "  Napa  ");
        assertThat(evaluate(values, product, false).outcome()).isEqualTo(Outcome.UNCHANGED);
    }

    // 13, 14
    @Test
    void anUpdateRowMustNameAKnownProductOfItsKindOnce() {
        var product = stored(null, null);
        var values = update(product);
        values.put("category", "Pain");
        values.put("id", "1-2-3-4-5");
        assertThat(problems(evaluate(values, null, false))).containsExactly("id:INVALID");

        values.put("id", UUID.randomUUID().toString());
        assertThat(problems(evaluate(values, null, false))).containsExactly("id:UNKNOWN_PRODUCT");

        values.put("id", PRODUCT.toString());
        var first = CatalogImportRules.evaluate(input(values, 2), product, ACTIVE, false, new HashSet<>());
        var second = CatalogImportRules.evaluate(input(values, 3), product, ACTIVE, false, Set.of(PRODUCT));
        assertThat(first.problems()).isEmpty();
        assertThat(problems(second)).containsExactly("id:DUPLICATE_ID");
        assertThat(second.problems().getFirst().row()).isEqualTo(3);

        var equipment = update(product);
        equipment.put("kind", "EQUIPMENT");
        assertThat(problems(evaluate(equipment, product, false))).contains("kind:KIND_MISMATCH");

        for (var change : List.of(List.of("version", "", "version:REQUIRED"),
                List.of("version", "abc", "version:INVALID"), List.of("active", "", "active:REQUIRED"))) {
            var changed = update(product);
            changed.put(change.get(0), change.get(1));
            assertThat(problems(evaluate(changed, product, false))).as(change.get(2)).containsExactly(change.get(2));
        }
    }

    // 15, 16, 17
    @Test
    void aModeratorsPriceCellIsNeverReadAndCountedOnlyWhenItDiffers() {
        var product = stored("10.00", "12.00");
        var values = update(product);
        values.put("sellingPrice", "11.00");

        var unchanged = evaluate(values, product, false);
        assertThat(unchanged.outcome()).isEqualTo(Outcome.UNCHANGED);
        assertThat(unchanged.priceCellIgnored()).isTrue();
        assertThat(unchanged.pricing()).isFalse();
        assertThat(unchanged.price()).isNull();

        values.put("name", "Napa Extra");
        var updated = evaluate(values, product, false);
        assertThat(updated.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(updated.priceCellIgnored()).isTrue();
        assertThat(updated.pricing()).isFalse();

        var equal = update(product);
        equal.put("sellingPrice", "10");
        equal.put("mrp", "12.0");
        assertThat(evaluate(equal, product, false).priceCellIgnored()).as("equal values").isFalse();
        equal.put("sellingPrice", "10.000");
        assertThat(evaluate(equal, product, false).priceCellIgnored()).as("another scale").isFalse();

        var unpriced = stored(null, null);
        var priced = update(unpriced);
        priced.put("sellingPrice", "10");
        var onUnpriced = evaluate(priced, unpriced, false);
        assertThat(onUnpriced.problems()).isEmpty();
        assertThat(onUnpriced.priceCellIgnored()).as("no stored price").isTrue();

        for (String cell : List.of("=1+1", "abc", "-5")) {
            var created = medicine();
            created.put("sellingPrice", cell);
            created.put("mrp", cell);
            var outcome = evaluate(created, null, false);
            assertThat(outcome.problems()).as(cell).isEmpty();
            assertThat(outcome.priceCellIgnored()).as(cell).isTrue();
        }
        var formulaCell = new ArrayList<>(input(medicine(), 2).cells());
        formulaCell.set(CatalogImportRules.PRICE, ImportSheet.Cell.FORMULA);
        assertThat(CatalogImportRules.evaluate(template(formulaCell), null, ACTIVE, false, Set.of()).problems())
                .isEmpty();

        var createdWithMrp = medicine();
        createdWithMrp.put("mrp", "5.00");
        assertThat(evaluate(createdWithMrp, null, false).priceCellIgnored()).as("a new row").isTrue();
    }

    // 18, 19
    @Test
    void anAdminsBlankMrpClearsItOnlyWhenAPriceIsGiven() {
        var product = stored("10.00", "12.00");
        var repriced = update(product);
        repriced.put("sellingPrice", "12.5");

        var outcome = evaluate(repriced, product, true);

        assertThat(outcome.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(outcome.pricing()).isTrue();
        assertThat(outcome.price()).hasToString("12.50");
        assertThat(outcome.mrp()).isNull();

        var renamed = update(product);
        renamed.put("active", "true");
        renamed.put("name", "Napa Extra");
        var untouched = evaluate(renamed, product, true);
        assertThat(untouched.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(untouched.pricing()).isFalse();
        assertThat(evaluate(update(product), product, true).outcome()).isEqualTo(Outcome.UNCHANGED);
    }

    // 22
    @Test
    void activatingWithoutAPriceAfterTheRowIsRefused() {
        var created = medicine();
        created.put("active", "true");
        assertThat(problems(evaluate(created, null, true))).containsExactly("active:PRICE_REQUIRED");
        created.put("sellingPrice", "5.00");
        assertThat(problems(evaluate(created, null, false))).containsExactly("active:PRICE_REQUIRED");

        var product = stored(null, null);
        var values = update(product);
        values.put("active", "true");
        assertThat(problems(evaluate(values, product, false))).containsExactly("active:PRICE_REQUIRED");
        assertThat(problems(evaluate(values, stored("4.00", null), false))).isEmpty();
    }

    // 23
    @Test
    void anAdminCreateRowMayPriceAndActivate() {
        var values = medicine();
        values.put("sellingPrice", "5.00");
        values.put("mrp", "6.00");
        values.put("active", "TRUE");

        var outcome = evaluate(values, null, true);

        assertThat(outcome.outcome()).isEqualTo(Outcome.CREATE);
        assertThat(outcome.pricing()).isTrue();
        assertThat(outcome.price()).hasToString("5.00");
        assertThat(outcome.mrp()).hasToString("6.00");
        assertThat(outcome.fields().active()).isTrue();
        assertThat(outcome.priceCellIgnored()).isFalse();
    }

    // 24
    @ParameterizedTest
    @ValueSource(strings = {"=SUM(A1)", "+x", "-x", "@x", " =x"})
    void formulaLikeTextIsAFormula(String text) {
        var values = medicine();
        values.put("description", text);
        assertThat(problems(evaluate(values, null, false))).containsExactly("description:FORMULA");
    }

    @Test
    void aCsvTextCellLosesExactlyOneLeadingQuoteAndOtherCellsKeepTheirs() {
        var values = medicine();
        values.put("name", "''Quoted");
        values.put("brandName", "'＝Brand");
        values.put("description", "'");
        values.put("requireValidation", "'false");

        var csv = parse(values, true);
        var xlsx = parse(values, false);

        assertThat(csv.text(CatalogImportRules.NAME)).isEqualTo("'Quoted");
        assertThat(csv.text(CatalogImportRules.BRAND)).isEqualTo("＝Brand");
        assertThat(csv.cell(CatalogImportRules.DESCRIPTION).blank()).isTrue();
        assertThat(csv.text(CatalogImportRules.REQUIRE_VALIDATION)).isEqualTo("'false");
        assertThat(xlsx.text(CatalogImportRules.NAME)).isEqualTo("''Quoted");
        assertThat(xlsx.text(CatalogImportRules.BRAND)).isEqualTo("'＝Brand");

        // a guarded formula is still a formula once the quote is removed
        var guarded = medicine();
        guarded.put("description", "'-x");
        assertThat(problems(CatalogImportRules.evaluate(parse(guarded, true), null, ACTIVE, false, Set.of())))
                .containsExactly("description:FORMULA");
    }

    @Test
    void aGuardedCsvExportRowReadsBackAsTheStoredValues() {
        var product = stored("12.00", "15.00");
        when(product.fields()).thenReturn(new ProductRules.CatalogFields("'Napa", null, "Paracetamol", null,
                "Tablet", "Strip", "＠ home", OLD, false, false));
        when(product.requireValidation()).thenReturn(false);
        when(product.active()).thenReturn(false);
        var price = PriceCalculator.price(PRODUCT, OLD, Money.parse("12.00"), Money.parse("15.00"), List.of(),
                PriceCalculatorTest.TODAY);
        var exported = new ArrayList<>(CatalogExportRows.row(product, price));
        for (int column : CatalogExportRows.TEXT_COLUMNS) {
            exported.set(column, CatalogExportRows.guard(exported.get(column)));
        }
        var sheet = new ImportSheet(List.of(cells(CatalogExportRows.HEADERS), cells(exported)), List.of(1, 2));

        var outcome = CatalogImportRules.evaluate(CatalogImportRules.parse(sheet, true).getFirst(), product, ACTIVE,
                true, Set.of());

        assertThat(outcome.problems()).isEmpty();
        assertThat(outcome.outcome()).isEqualTo(Outcome.UNCHANGED);
    }

    @Test
    void formulaAndErrorCellsAreReportedOnceOnTheirColumn() {
        var cells = new ArrayList<>(input(medicine(), 2).cells());
        cells.set(CatalogImportRules.NAME, ImportSheet.Cell.FORMULA);
        cells.set(CatalogImportRules.VERSION, ImportSheet.Cell.FORMULA);
        cells.set(CatalogImportRules.PRICE, ImportSheet.Cell.FORMULA);

        var outcome = CatalogImportRules.evaluate(template(cells), null, ACTIVE, true, Set.of());

        assertThat(problems(outcome)).containsExactly("version:FORMULA", "name:FORMULA", "sellingPrice:FORMULA");
        assertThat(outcome.problems()).extracting(Problem::product).containsOnlyNulls();

        var error = new ArrayList<>(input(medicine(), 2).cells());
        error.set(CatalogImportRules.SALE_UNIT, ImportSheet.Cell.ERROR);
        assertThat(problems(CatalogImportRules.evaluate(template(error), null, ACTIVE, false, Set.of())))
                .containsExactly("saleUnit:INVALID");

        var product = stored(null, null);
        var values = update(product);
        values.put("category", "Pain");
        var id = new ArrayList<>(input(values, 2).cells());
        id.set(CatalogImportRules.ID, ImportSheet.Cell.FORMULA);
        assertThat(problems(CatalogImportRules.evaluate(template(id), null, ACTIVE, false, Set.of())))
                .containsExactly("id:FORMULA");

        var several = new ArrayList<>(input(update(product), 2).cells());
        for (int column : new int[] {CatalogImportRules.KIND, CatalogImportRules.CATEGORY,
                CatalogImportRules.REQUIRE_VALIDATION, CatalogImportRules.ACTIVE}) {
            several.set(column, ImportSheet.Cell.FORMULA);
        }
        assertThat(problems(CatalogImportRules.evaluate(template(several), product, ACTIVE, false, Set.of())))
                .containsExactly("kind:FORMULA", "category:FORMULA", "requireValidation:FORMULA", "active:FORMULA");
    }

    // 26
    @Test
    void aBlankOptionalCellOnAnUpdateRowClearsTheField() {
        var product = stored(null, null);
        when(product.fields()).thenReturn(new ProductRules.CatalogFields("Napa", "Beximco", "Paracetamol", null,
                "Tablet", "Strip", "Old text", OLD, false, false));
        var values = update(product);
        values.remove("brandName");
        values.remove("description");

        var outcome = evaluate(values, product, false);

        assertThat(outcome.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(outcome.fields().brandName()).isNull();
        assertThat(outcome.fields().description()).isNull();
    }

    // 27
    @Test
    void severalProblemsAreListedInColumnOrderWithTheNameCutTo160() {
        var values = medicine();
        values.remove("saleUnit");
        values.put("name", "n".repeat(170));
        values.put("description", "=x");

        var outcome = evaluate(values, null, false);

        assertThat(outcome.outcome()).isEqualTo(Outcome.PROBLEM);
        assertThat(problems(outcome)).containsExactly("name:INVALID", "saleUnit:REQUIRED", "description:FORMULA");
        assertThat(outcome.problems()).extracting(Problem::product).containsOnly("n".repeat(160));
        assertThat(outcome.problems()).extracting(Problem::row).containsOnly(2);

        // the cut never splits a surrogate pair
        values.put("name", "n".repeat(159) + "😀" + "n".repeat(20));
        assertThat(evaluate(values, null, false).problems()).extracting(Problem::product)
                .containsOnly("n".repeat(159));
    }

    // Ticket 22.01: derived export columns

    private static final List<String> EXPORTED = List.of("90.00", "PRODUCT", "PERCENTAGE", "10", "10.00");

    /** U-I4, U-I5 and U-I6 */
    @Test
    void derivedCellsAreNeverReadIntoAPriceOrAProblem() {
        var admins = stored("12.00", "15.00");
        var priced = update(admins);
        priced.put("sellingPrice", "12.00");
        priced.put("mrp", "15.00");
        var other = cells(List.of("1.00", "CATEGORY", "FLAT", "11.00", "11.00"));

        var unchanged = CatalogImportRules.evaluate(withDerived(priced, other), admins, ACTIVE, true, Set.of());
        assertThat(unchanged.outcome()).isEqualTo(Outcome.UNCHANGED);
        assertThat(unchanged.pricing()).isFalse();

        priced.put("sellingPrice", "13.00");
        var repriced = CatalogImportRules.evaluate(withDerived(priced, other), admins, ACTIVE, true, Set.of());
        assertThat(repriced.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(repriced.price().compareTo(Money.parse("13.00"))).isZero();
        assertThat(repriced.mrp().compareTo(Money.parse("15.00"))).isZero();

        var product = stored("12.00", null);
        for (var derived : List.of(ImportSheet.Cell.text("=1+1"), ImportSheet.Cell.FORMULA, ImportSheet.Cell.ERROR,
                ImportSheet.Cell.text("abc"))) {
            var input = withDerived(update(product), List.of(derived, derived, derived, derived, derived));

            var outcome = CatalogImportRules.evaluate(input, product, ACTIVE, true, Set.of());

            assertThat(outcome.problems()).as(String.valueOf(derived)).isEmpty();
            assertThat(outcome.outcome()).as(String.valueOf(derived)).isEqualTo(Outcome.UNCHANGED);
        }

        var values = update(product);
        values.put("sellingPrice", "12.00");
        var moderated = CatalogImportRules.evaluate(withDerived(values, cells(List.of("1.00", "", "", "", "0.50"))),
                product, ACTIVE, false, Set.of());
        assertThat(moderated.priceCellIgnored()).isFalse();
        assertThat(moderated.outcome()).isEqualTo(Outcome.UNCHANGED);
    }

    /** U-I1 and U-I8 */
    @Test
    void parseKeepsDerivedCellsApartInDerivedColumnOrder() {
        var header = new ArrayList<>(CatalogImportRules.COLUMNS);
        header.addAll(CatalogImportRules.DERIVED_COLUMNS);
        var row = new ArrayList<>(values(medicine()));
        row.addAll(EXPORTED);
        var exported = parse(header, row, false);
        assertThat(exported.derived()).extracting(ImportSheet.Cell::text).containsExactlyElementsOf(EXPORTED);
        assertThat(exported.cells()).isEqualTo(input(medicine(), 2).cells());
        assertThat(exported.row()).isEqualTo(2);

        var reversedHeader = new ArrayList<>(CatalogImportRules.DERIVED_COLUMNS.reversed().stream()
                .map(name -> name.toUpperCase()).toList());
        reversedHeader.addAll(CatalogImportRules.COLUMNS);
        var reversedRow = new ArrayList<>(EXPORTED.reversed());
        reversedRow.addAll(values(medicine()));
        assertThat(parse(reversedHeader, reversedRow, false).derived()).extracting(ImportSheet.Cell::text)
                .containsExactlyElementsOf(EXPORTED);

        var onlyKind = new ArrayList<>(CatalogImportRules.COLUMNS);
        onlyKind.add("derived.discountKind");
        var kindRow = new ArrayList<>(values(medicine()));
        kindRow.add("PERCENTAGE");
        var kind = parse(onlyKind, kindRow, false).derived();
        assertThat(kind.get(2).text()).isEqualTo("PERCENTAGE");
        assertThat(kind).filteredOn(java.util.Objects::isNull).hasSize(4);

        assertThat(input(medicine(), 2).derived()).hasSize(5).containsOnlyNulls();

        var quoted = new ArrayList<>(values(medicine()));
        quoted.addAll(List.of("'90.00", "", "", "", ""));
        assertThat(parse(header, quoted, true).derived().getFirst().text()).isEqualTo("'90.00");

        var errorRow = new ArrayList<>(cells(row));
        errorRow.set(header.indexOf("derived.discountSaving"), ImportSheet.Cell.ERROR);
        var withError = CatalogImportRules.parse(new ImportSheet(List.of(cells(header), errorRow), List.of(1, 2)));
        assertThat(withError.getFirst().derived().get(4)).isEqualTo(ImportSheet.Cell.ERROR);
    }

    /** U-I9 and U-I10: the expected strings are written out, not computed by the export. */
    @Test
    void derivedChangedComparesNumbersByValueNamesIgnoringCaseAndSkipsAbsentColumns() {
        assertThat(changed(EXPORTED, EXPORTED)).isFalse();
        assertThat(changed(List.of("90", "PRODUCT", "PERCENTAGE", "10.0", "10.000"), EXPORTED)).isFalse();
        assertThat(changed(List.of("90.0", "product", "percentage", "10", "10"), EXPORTED)).isFalse();

        var edits = List.of("1.00", "CATEGORY", "FLAT", "11", "99.00");
        for (int i = 0; i < 5; i++) {
            var cells = new ArrayList<>(EXPORTED);
            cells.set(i, edits.get(i));
            assertThat(changed(cells, EXPORTED)).as("column %d edited", i).isTrue();
            cells.set(i, "");
            assertThat(changed(cells, EXPORTED)).as("column %d cleared", i).isTrue();
        }

        var none = List.of("80.00", "", "", "", "");
        assertThat(changed(none, none)).isFalse();
        assertThat(changed(List.of("80.00", "PRODUCT", "", "", ""), none)).isTrue();
        var empty = List.of("", "", "", "", "");
        assertThat(changed(empty, empty)).isFalse();
        assertThat(changed(List.of("1.00", "", "", "", ""), empty)).isTrue();

        for (String odd : List.of("abc", "=1+1", "'90.00")) {
            assertThat(changed(List.of(odd, "PRODUCT", "PERCENTAGE", "10", "10.00"), EXPORTED)).as(odd).isTrue();
        }
        // Number text over 32 characters counts as changed without being parsed, even when its value is equal.
        assertThat(changed(List.of("0".repeat(27) + "90.00", "PRODUCT", "PERCENTAGE", "10", "10.00"), EXPORTED))
                .isFalse();
        assertThat(changed(List.of("0".repeat(28) + "90.00", "PRODUCT", "PERCENTAGE", "10", "10.00"), EXPORTED))
                .isTrue();
        for (var cell : List.of(ImportSheet.Cell.FORMULA, ImportSheet.Cell.ERROR)) {
            var cells = new ArrayList<>(cells(EXPORTED));
            cells.set(0, cell);
            assertThat(CatalogImportRules.derivedChanged(new RowInput(2, input(medicine(), 2).cells(), cells),
                    EXPORTED)).isTrue();
        }

        var withoutSaving = new ArrayList<ImportSheet.Cell>(cells(EXPORTED.subList(0, 4)));
        withoutSaving.add(null);
        assertThat(CatalogImportRules.derivedChanged(new RowInput(2, input(medicine(), 2).cells(), withoutSaving),
                EXPORTED)).isFalse();
        assertThat(CatalogImportRules.derivedChanged(input(medicine(), 2), EXPORTED)).isFalse();
    }

    private static List<String> with(List<String> header, String extra) {
        var all = new ArrayList<>(header);
        all.add(extra);
        return all;
    }

    private static void assertRefusedHeader(String label, List<ImportSheet.Cell> header) {
        assertThatThrownBy(() -> CatalogImportRules.columns(header)).as(label)
                .isInstanceOf(ImportColumnsInvalidException.class);
    }

    private static boolean changed(List<String> cells, List<String> expected) {
        var header = new ArrayList<>(CatalogImportRules.COLUMNS);
        header.addAll(CatalogImportRules.DERIVED_COLUMNS);
        var row = new ArrayList<>(values(medicine()));
        row.addAll(cells);
        return CatalogImportRules.derivedChanged(parse(header, row, false), expected);
    }

    private static RowInput parse(List<String> header, List<String> row, boolean csv) {
        return CatalogImportRules.parse(new ImportSheet(List.of(cells(header), cells(row)), List.of(1, 2)), csv)
                .getFirst();
    }

    /** A row of a file without derived columns. */
    private static RowInput template(List<ImportSheet.Cell> cells) {
        return new RowInput(2, cells, Arrays.asList(new ImportSheet.Cell[CatalogImportRules.DERIVED_COLUMNS.size()]));
    }

    private static RowInput withDerived(Map<String, String> values, List<ImportSheet.Cell> derived) {
        return new RowInput(2, input(values, 2).cells(), derived);
    }

    private static Map<String, String> medicine() {
        var values = new HashMap<String, String>();
        values.put("kind", "MEDICINE");
        values.put("name", "Napa");
        values.put("genericName", "Paracetamol");
        values.put("dosageForm", "Tablet");
        values.put("category", "Pain");
        values.put("saleUnit", "Strip");
        values.put("requireValidation", "false");
        return values;
    }

    /** An update row that repeats the stored Product of {@link #stored}. */
    private static Map<String, String> update(Product product) {
        var values = medicine();
        values.put("id", PRODUCT.toString());
        values.put("version", String.valueOf(product.version()));
        values.put("category", "Old category");
        values.put("active", "false");
        return values;
    }

    private static Product stored(String price, String mrp) {
        var product = mock(Product.class);
        var category = mock(Category.class);
        when(category.id()).thenReturn(OLD);
        when(category.name()).thenReturn("Old category");
        when(product.id()).thenReturn(PRODUCT);
        when(product.kind()).thenReturn(ProductKind.MEDICINE);
        when(product.category()).thenReturn(category);
        when(product.version()).thenReturn(5L);
        when(product.sellingPrice()).thenReturn(price == null ? null : Money.parse(price));
        when(product.mrp()).thenReturn(mrp == null ? null : Money.parse(mrp));
        when(product.fields()).thenReturn(new ProductRules.CatalogFields("Napa", null, "Paracetamol", null,
                "Tablet", "Strip", null, OLD, false, false));
        return product;
    }

    private static RowOutcome evaluate(Map<String, String> values, Product stored, boolean admin) {
        return CatalogImportRules.evaluate(input(values, 2), stored, ACTIVE, admin, Set.of());
    }

    private static RowInput input(Map<String, String> values, int row) {
        var header = cells(CatalogImportRules.COLUMNS);
        var sheet = new ImportSheet(List.of(header, cells(values(values))), List.of(1, row));
        return CatalogImportRules.parse(sheet).getFirst();
    }

    private static RowInput parse(Map<String, String> values, boolean csv) {
        var sheet = new ImportSheet(List.of(cells(CatalogImportRules.COLUMNS), cells(values(values))), List.of(1, 2));
        return CatalogImportRules.parse(sheet, csv).getFirst();
    }

    private static List<String> values(Map<String, String> values) {
        return CatalogImportRules.COLUMNS.stream().map(column -> values.getOrDefault(column, "")).toList();
    }

    private static List<ImportSheet.Cell> cells(List<String> texts) {
        return texts.stream().map(ImportSheet.Cell::text).toList();
    }

    private static List<String> problems(RowOutcome outcome) {
        return outcome.problems().stream().map(problem -> problem.column() + ":" + problem.code()).toList();
    }
}
