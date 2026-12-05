package bd.mediwish.catalog;

import bd.mediwish.catalog.CatalogImportReport.Problem;
import bd.mediwish.catalog.CatalogImportRules.Outcome;
import bd.mediwish.catalog.CatalogImportRules.RowInput;
import bd.mediwish.catalog.CatalogImportRules.RowOutcome;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** The case table of the Ticket 21 plan (T2); each case fails when its rule is removed. */
class CatalogImportRulesTest {
    private static final UUID PAIN = UUID.fromString("2a1f6c4e-0000-4000-8000-000000000001");
    private static final UUID FEVER = UUID.fromString("2a1f6c4e-0000-4000-8000-000000000002");
    private static final UUID OLD = UUID.fromString("2a1f6c4e-0000-4000-8000-000000000003");
    private static final UUID PRODUCT = UUID.fromString("7b0c1d2e-0000-4000-8000-000000000010");
    private static final Map<String, UUID> ACTIVE = Map.of("pain", PAIN, "fever", FEVER);

    // 1, 2
    @Test
    void headersMayBeReorderedMixedCaseAndPadded() {
        var header = new ArrayList<>(CatalogImportRules.COLUMNS.reversed().stream()
                .map(name -> ImportSheet.Cell.text("  " + name.toUpperCase() + " ")).toList());
        header.add(ImportSheet.Cell.MISSING);

        var positions = CatalogImportRules.columns(header);

        assertThat(positions).containsEntry("id", 14).containsEntry("mrp", 0).hasSize(15);
    }

    @Test
    void aMissingRepeatedOrExtraHeaderRefusesTheFile() {
        var columns = new ArrayList<>(CatalogImportRules.COLUMNS);
        assertThatThrownBy(() -> CatalogImportRules.columns(cells(columns.subList(0, 14))))
                .isInstanceOf(ImportColumnsInvalidException.class);
        var repeated = new ArrayList<>(columns.subList(0, 14));
        repeated.add("name");
        assertThatThrownBy(() -> CatalogImportRules.columns(cells(repeated)))
                .isInstanceOf(ImportColumnsInvalidException.class);
        // Every column present and one repeated: only the repeat check refuses it, not the column count.
        var complete = new ArrayList<>(columns);
        complete.add("NAME");
        assertThatThrownBy(() -> CatalogImportRules.columns(cells(complete)))
                .isInstanceOf(ImportColumnsInvalidException.class);
        var extra = new ArrayList<>(columns);
        extra.add("effectivePrice");
        assertThatThrownBy(() -> CatalogImportRules.columns(cells(extra)))
                .isInstanceOf(ImportColumnsInvalidException.class);
    }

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
    }

    // 3, 7
    @Test
    void aValidMedicineCreateRowForAModeratorIsTrimmedAndInactive() {
        var values = medicine();
        values.put("name", "  Napa 500  ");
        values.put("kind", "medicine");

        var outcome = evaluate(values, null, false);

        assertThat(outcome.outcome()).isEqualTo(Outcome.CREATE);
        assertThat(outcome.kind()).isEqualTo(ProductKind.MEDICINE);
        assertThat(outcome.fields().name()).isEqualTo("Napa 500");
        assertThat(outcome.fields().categoryId()).isEqualTo(PAIN);
        assertThat(outcome.fields().active()).isFalse();
        assertThat(outcome.pricing()).isFalse();
        assertThat(outcome.problems()).isEmpty();
    }

    // 4
    @Test
    void aCreateRowWithAVersionIsInvalid() {
        var values = medicine();
        values.put("version", "0");
        assertThat(problems(evaluate(values, null, true))).containsExactly("version:INVALID");
    }

    // 5
    @Test
    void medicineFieldsAreRequiredForMedicineAndRefusedForEquipment() {
        var medicine = medicine();
        medicine.remove("genericName");
        assertThat(problems(evaluate(medicine, null, false))).containsExactly("genericName:REQUIRED");

        var equipment = equipment();
        equipment.put("dosageForm", "Tablet");
        assertThat(problems(evaluate(equipment, null, false))).containsExactly("dosageForm:INVALID");
        equipment.remove("dosageForm");
        assertThat(evaluate(equipment, null, false).outcome()).isEqualTo(Outcome.CREATE);
    }

    // 6
    @Test
    void tooLongTextAndControlCharactersAreInvalid() {
        var values = medicine();
        values.put("name", "n".repeat(161));
        values.put("saleUnit", "Str\u0001ip");
        assertThat(problems(evaluate(values, null, false))).containsExactly("name:INVALID", "saleUnit:INVALID");

        values.put("name", "n".repeat(160));
        values.put("saleUnit", "Strip");
        values.put("description", "Line one\nLine two");
        assertThat(evaluate(values, null, false).outcome()).isEqualTo(Outcome.CREATE);
    }

    // 8
    @Test
    void aBooleanMustBeTrueOrFalse() {
        var values = medicine();
        values.put("requireValidation", "yes");
        assertThat(problems(evaluate(values, null, false))).containsExactly("requireValidation:INVALID");
        values.put("requireValidation", "TRUE");
        assertThat(evaluate(values, null, false).fields().requireValidation()).isTrue();
    }

    // 9
    @Test
    void anUnknownOrInactiveCategoryOnACreateRowIsUnknown() {
        var values = medicine();
        values.put("category", "Nowhere");
        assertThat(problems(evaluate(values, null, false))).containsExactly("category:UNKNOWN_CATEGORY");
        values.put("category", "Old category");
        assertThat(problems(evaluate(values, null, false))).containsExactly("category:UNKNOWN_CATEGORY");
        values.put("category", "FEVER");
        assertThat(evaluate(values, null, false).fields().categoryId()).isEqualTo(FEVER);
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

    // 11
    @Test
    void anUpdateRowThatChangesNothingIsUnchangedWhateverItsVersion() {
        var product = stored(null, null);
        var values = update(product);
        values.put("version", "0");
        values.put("name", "  Napa  ");

        assertThat(evaluate(values, product, false).outcome()).isEqualTo(Outcome.UNCHANGED);
    }

    // 12
    @Test
    void aChangingRowWithAnOldVersionIsStale() {
        var product = stored(null, null);
        var values = update(product);
        values.put("version", "4");
        values.put("name", "Napa Extra");

        assertThat(problems(evaluate(values, product, false))).containsExactly("version:STALE");
        values.put("version", "5");
        assertThat(evaluate(values, product, false).outcome()).isEqualTo(Outcome.UPDATE);
    }

    // 13
    @Test
    void anUpdateRowWithAnotherKindIsAMismatch() {
        var product = stored(null, null);
        var values = update(product);
        values.put("kind", "EQUIPMENT");
        assertThat(problems(evaluate(values, product, false))).contains("kind:KIND_MISMATCH");
    }

    // 14
    @Test
    void idsMustBeWellFormedKnownAndUnique() {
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
    }

    // 15
    @Test
    void aModeratorsChangedPriceCellIsIgnoredAndCounted() {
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

        var created = medicine();
        created.put("mrp", "5.00");
        assertThat(evaluate(created, null, false).priceCellIgnored()).isTrue();
    }

    // 16
    @Test
    void aModeratorsPriceCellEqualToTheStoredPriceIsNotCounted() {
        var product = stored("10.00", "12.00");
        var values = update(product);
        values.put("sellingPrice", "10");
        values.put("mrp", "12.0");
        assertThat(evaluate(values, product, false).priceCellIgnored()).isFalse();

        values.put("sellingPrice", "10.000");
        assertThat(evaluate(values, product, false).priceCellIgnored()).isFalse();
    }

    // 17
    @ParameterizedTest
    @ValueSource(strings = {"=1+1", "abc", "-5"})
    void aModeratorsPriceCellIsNeverValidated(String cell) {
        var values = medicine();
        values.put("sellingPrice", cell);
        values.put("mrp", cell);
        var outcome = evaluate(values, null, false);
        assertThat(outcome.problems()).isEmpty();
        assertThat(outcome.priceCellIgnored()).isTrue();

        var formulaCell = new ArrayList<>(input(medicine(), 2).cells());
        formulaCell.set(CatalogImportRules.PRICE, ImportSheet.Cell.FORMULA);
        assertThat(CatalogImportRules.evaluate(template(formulaCell), null, ACTIVE, false, Set.of())
                .problems()).isEmpty();
    }

    // 18
    @Test
    void anAdminSellingPriceWithABlankMrpClearsTheMrp() {
        var product = stored("10.00", "12.00");
        var values = update(product);
        values.put("sellingPrice", "12.5");

        var outcome = evaluate(values, product, true);

        assertThat(outcome.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(outcome.pricing()).isTrue();
        assertThat(outcome.price()).hasToString("12.50");
        assertThat(outcome.mrp()).isNull();
    }

    // 19
    @Test
    void anAdminRowWithBothPriceCellsBlankLeavesPricingUntouched() {
        var product = stored("10.00", "12.00");
        var values = update(product);
        values.put("active", "true");
        values.put("name", "Napa Extra");

        var outcome = evaluate(values, product, true);

        assertThat(outcome.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(outcome.pricing()).isFalse();
        assertThat(evaluate(update(product), product, true).outcome()).isEqualTo(Outcome.UNCHANGED);
    }

    // 20
    @Test
    void anAdminMrpWithoutASellingPriceIsAProblemOnMrp() {
        var values = medicine();
        values.put("mrp", "12.00");
        assertThat(problems(evaluate(values, null, true))).containsExactly("mrp:MRP_NEEDS_PRICE");
    }

    // 21
    @Test
    void anAdminSellingPriceAboveMrpOrInAnInvalidFormatIsRefused() {
        var values = medicine();
        values.put("sellingPrice", "13.00");
        values.put("mrp", "12.00");
        assertThat(problems(evaluate(values, null, true))).containsExactly("mrp:PRICE_ABOVE_MRP");

        values.remove("mrp");
        for (String invalid : List.of("0", "-1", "1.234", "1e3", "abc", "10000000.00")) {
            values.put("sellingPrice", invalid);
            assertThat(problems(evaluate(values, null, true))).as(invalid).containsExactly("sellingPrice:INVALID");
        }
        values.put("sellingPrice", "9999999.99");
        assertThat(evaluate(values, null, true).price()).hasToString("9999999.99");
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
    }

    @Test
    void aGuardedFormulaIsStillAFormulaAfterTheCsvQuoteIsRemoved() {
        var values = medicine();
        values.put("description", "'-x");
        var outcome = CatalogImportRules.evaluate(parse(values, true), null, ACTIVE, false, Set.of());
        assertThat(problems(outcome)).containsExactly("description:FORMULA");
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
    void aFormulaCellIsAFormulaAndNothingElseIsReportedForIt() {
        var cells = new ArrayList<>(input(medicine(), 2).cells());
        cells.set(CatalogImportRules.NAME, ImportSheet.Cell.FORMULA);
        cells.set(CatalogImportRules.VERSION, ImportSheet.Cell.FORMULA);
        cells.set(CatalogImportRules.PRICE, ImportSheet.Cell.FORMULA);

        var outcome = CatalogImportRules.evaluate(template(cells), null, ACTIVE, true, Set.of());

        assertThat(problems(outcome)).containsExactly("version:FORMULA", "name:FORMULA", "sellingPrice:FORMULA");
        assertThat(outcome.problems()).extracting(Problem::product).containsOnlyNulls();
    }

    @Test
    void anErrorCellIsInvalid() {
        var cells = new ArrayList<>(input(medicine(), 2).cells());
        cells.set(CatalogImportRules.SALE_UNIT, ImportSheet.Cell.ERROR);
        assertThat(problems(CatalogImportRules.evaluate(template(cells), null, ACTIVE, false, Set.of())))
                .containsExactly("saleUnit:INVALID");
    }

    // 25
    @Test
    void aNegativeAdminSellingPriceIsInvalidNotAFormula() {
        var values = medicine();
        values.put("sellingPrice", "-5");
        assertThat(problems(evaluate(values, null, true))).containsExactly("sellingPrice:INVALID");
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
    void twoProblemsInOneRowAreBothReportedInColumnOrder() {
        var values = medicine();
        values.remove("saleUnit");
        values.put("name", "n".repeat(170));
        values.put("description", "=x");

        var outcome = evaluate(values, null, false);

        assertThat(outcome.outcome()).isEqualTo(Outcome.PROBLEM);
        assertThat(problems(outcome)).containsExactly("name:INVALID", "saleUnit:REQUIRED", "description:FORMULA");
        assertThat(outcome.problems()).extracting(Problem::product).containsOnly("n".repeat(160));
        assertThat(outcome.problems()).extracting(Problem::row).containsOnly(2);
    }

    @Test
    void aShortenedProductNameNeverSplitsACharacter() {
        var values = medicine();
        values.remove("saleUnit");
        values.put("name", "n".repeat(159) + "😀" + "n".repeat(20));

        assertThat(evaluate(values, null, false).problems()).extracting(Problem::product)
                .containsOnly("n".repeat(159));
    }

    // Ticket 22.01: derived export columns

    private static final List<String> EXPORTED = List.of("90.00", "PRODUCT", "PERCENTAGE", "10", "10.00");

    /** U-I1 */
    @Test
    void anExportHeaderIsAcceptedAndTheTemplateCellsEqualAFifteenColumnFiles() {
        var header = new ArrayList<>(CatalogImportRules.COLUMNS);
        header.addAll(CatalogImportRules.DERIVED_COLUMNS);
        var row = new ArrayList<>(values(medicine()));
        row.addAll(EXPORTED);

        var input = CatalogImportRules.parse(new ImportSheet(List.of(cells(header), cells(row)), List.of(1, 2)))
                .getFirst();

        assertThat(input.cells()).isEqualTo(input(medicine(), 2).cells());
        assertThat(input.row()).isEqualTo(2);
    }

    /** U-I2 */
    @Test
    void derivedColumnsMayComeFirstInAnyCaseAndOnlySomeOfThem() {
        var header = new ArrayList<>(List.of("DERIVED.EffectivePrice", " derived.DISCOUNTKIND "));
        header.addAll(CatalogImportRules.COLUMNS);

        var positions = CatalogImportRules.columns(cells(header));

        assertThat(positions).containsEntry("derived.effectivePrice", 0).containsEntry("derived.discountKind", 1)
                .containsEntry("id", 2).hasSize(17);
    }

    /** U-I3, with the accepted header as its positive control. */
    @Test
    void aRepeatedOrUnknownDerivedHeaderRefusesTheFile() {
        var accepted = new ArrayList<>(CatalogImportRules.COLUMNS);
        accepted.addAll(CatalogImportRules.DERIVED_COLUMNS);
        assertThat(CatalogImportRules.columns(cells(accepted))).hasSize(20);
        for (String stray : List.of("derived.effectivePrice", "DERIVED.EFFECTIVEPRICE", "derived.foo", "derived.",
                "effectivePrice", "appliedDiscount")) {
            var header = new ArrayList<>(accepted);
            header.add(stray);
            assertThatThrownBy(() -> CatalogImportRules.columns(cells(header))).as(stray)
                    .isInstanceOf(ImportColumnsInvalidException.class);
        }
    }

    /** U-I4 */
    @Test
    void derivedCellsAreNeverValidated() {
        var product = stored("12.00", null);
        for (var derived : List.of(ImportSheet.Cell.text("=1+1"), ImportSheet.Cell.FORMULA, ImportSheet.Cell.ERROR,
                ImportSheet.Cell.text("abc"))) {
            var input = withDerived(update(product), List.of(derived, derived, derived, derived, derived));

            var outcome = CatalogImportRules.evaluate(input, product, ACTIVE, true, Set.of());

            assertThat(outcome.problems()).as(String.valueOf(derived)).isEmpty();
            assertThat(outcome.outcome()).isEqualTo(Outcome.UNCHANGED);
        }
    }

    /** U-I5 */
    @Test
    void anAdminsPriceComesOnlyFromThePriceCells() {
        var product = stored("12.00", "15.00");
        var values = update(product);
        values.put("sellingPrice", "12.00");
        values.put("mrp", "15.00");
        var other = cells(List.of("1.00", "CATEGORY", "FLAT", "11.00", "11.00"));

        var unchanged = CatalogImportRules.evaluate(withDerived(values, other), product, ACTIVE, true, Set.of());
        assertThat(unchanged.outcome()).isEqualTo(Outcome.UNCHANGED);
        assertThat(unchanged.pricing()).isFalse();

        values.put("sellingPrice", "13.00");
        var repriced = CatalogImportRules.evaluate(withDerived(values, other), product, ACTIVE, true, Set.of());
        assertThat(repriced.outcome()).isEqualTo(Outcome.UPDATE);
        assertThat(repriced.price().compareTo(Money.parse("13.00"))).isZero();
        assertThat(repriced.mrp().compareTo(Money.parse("15.00"))).isZero();
    }

    /** U-I6 */
    @Test
    void aModeratorsEditedDerivedCellsAreNotPriceCells() {
        var product = stored("12.00", null);
        var values = update(product);
        values.put("sellingPrice", "12.00");

        var outcome = CatalogImportRules.evaluate(withDerived(values, cells(List.of("1.00", "", "", "", "0.50"))),
                product, ACTIVE, false, Set.of());

        assertThat(outcome.priceCellIgnored()).isFalse();
        assertThat(outcome.outcome()).isEqualTo(Outcome.UNCHANGED);
    }

    /** U-I7, with the same file without the stray value as its positive control. */
    @Test
    void aValueUnderNoHeaderAfterTheDerivedColumnsIsStillAnExtraColumn() {
        var header = new ArrayList<>(cells(CatalogImportRules.COLUMNS));
        header.addAll(cells(CatalogImportRules.DERIVED_COLUMNS));
        var data = new ArrayList<>(cells(values(medicine())));
        data.addAll(cells(List.of("", "", "", "", "")));
        assertThat(CatalogImportRules.parse(new ImportSheet(List.of(header, data), List.of(1, 2)))).hasSize(1);

        data.add(ImportSheet.Cell.text("1.00"));
        assertThatThrownBy(() -> CatalogImportRules.parse(new ImportSheet(List.of(header, data), List.of(1, 2))))
                .isInstanceOf(ImportColumnsInvalidException.class);
    }

    /** U-I8 */
    @Test
    void parseKeepsDerivedCellsApartInDerivedColumnOrder() {
        var header = new ArrayList<>(CatalogImportRules.COLUMNS);
        header.addAll(CatalogImportRules.DERIVED_COLUMNS);
        var row = new ArrayList<>(values(medicine()));
        row.addAll(EXPORTED);
        var exported = parse(header, row, false);
        assertThat(exported.derived()).extracting(ImportSheet.Cell::text).containsExactlyElementsOf(EXPORTED);
        assertThat(exported.cells()).isEqualTo(input(medicine(), 2).cells());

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
    }

    /** U-I9: the expected strings are written out, not computed by the export. */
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
        assertThat(changed(List.of("90.00", "PRODUCT", "PERCENTAGE", "10", "1" + "0".repeat(60_000)), EXPORTED))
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

    private static Map<String, String> equipment() {
        var values = medicine();
        values.put("kind", "EQUIPMENT");
        values.put("name", "Thermometer");
        values.remove("genericName");
        values.remove("dosageForm");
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
