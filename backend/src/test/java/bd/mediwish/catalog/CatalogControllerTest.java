package bd.mediwish.catalog;

import bd.mediwish.web.StaleUpdateException;
import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CatalogControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID CATEGORY_ID = UUID.fromString("0b8e3f52-9c1a-4d67-a2e4-7f3b5c9d1e20");
    private static final UUID PRODUCT_ID = UUID.fromString("6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14");
    private static final Instant NOW = Instant.parse("2026-10-06T00:00:00Z");
    private static final String CATEGORY_CREATE = "{\"id\":\"" + CATEGORY_ID + "\",\"name\":\"Synthetic supplies\"}";
    private static final String CATEGORY_UPDATE = "{\"name\":\"Synthetic supplies\",\"active\":false,\"version\":2}";
    private static final String PRODUCT_CREATE = """
            {"id":"%s","kind":"MEDICINE","name":"Synthetic medicine","brandName":"Synthetic brand",
             "genericName":"Synthetic compound","manufacturer":"Synthetic maker","dosageForm":"Tablet 5 mg",
             "saleUnit":"Strip of 10 tablets","description":"Synthetic description",
             "categoryId":"%s","requireValidation":false}
            """.formatted(PRODUCT_ID, CATEGORY_ID);
    private static final String PRODUCT_RESPONSE = """
            {"id":"%s","kind":"MEDICINE","name":"Synthetic medicine","brandName":"Synthetic brand",
             "genericName":"Synthetic compound","dosageForm":"Tablet 5 mg","manufacturer":"Synthetic maker",
             "categoryId":"%s","categoryName":"Synthetic supplies","saleUnit":"Strip of 10 tablets",
             "sellingPrice":null,"mrp":null,"active":false,"requireValidation":false,"status":"NEEDS_PRICE",
             "description":"Synthetic description","version":0,"updatedAt":"2026-10-06T00:00:00Z",
             "updatedByUsername":"catalog.admin","history":[{"occurredAt":"2026-10-06T00:00:00Z",
             "actorUsername":"catalog.admin","changeType":"CREATED","oldSellingPrice":null,
             "newSellingPrice":null,"oldMrp":null,"newMrp":null,"oldRequireValidation":null,
             "newRequireValidation":false,"discount":null}],"effectivePrice":null,"appliedDiscount":null}
            """.formatted(PRODUCT_ID, CATEGORY_ID);
    private static final String PRODUCT_UPDATE = changed(changed(removed(removed(PRODUCT_CREATE, "id"), "kind"),
            "active", "true"), "version", "7");
    private static final String PRICING_UPDATE = "{\"sellingPrice\":\"11.5\",\"mrp\":\"12\",\"version\":7}";
    private static final CurrentUser ADMIN = new CurrentUser(UUID.randomUUID(), UUID.randomUUID(),
            new UserProfile("catalog.admin", "01700000000", null, UserRole.ADMIN), Set.of(UserRole.ADMIN),
            Set.of("ROLE_ADMIN"));
    private final CategoryService categories = mock(CategoryService.class);
    private final ProductService products = mock(ProductService.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(ADMIN, null, java.util.List.of()));
        mvc = WebTestFixtures.catalogMvc(new CatalogController(categories, products));
    }

    @AfterEach
    void clearPrincipal() { SecurityContextHolder.clearContext(); }

    @Test
    void categoryListPassesDefaultOrExplicitFiltersAndReturnsThePage() throws Exception {
        when(categories.list(true, 0, 20)).thenReturn(new CatalogPage<>(
                List.of(new CategoryView(CATEGORY_ID, "Synthetic supplies", false, 4, 2)), 0, 20, 1));
        when(categories.list(false, 2, 50)).thenReturn(new CatalogPage<>(List.of(), 2, 50, 1));

        var defaults = mvc.perform(get("/api/staff/categories"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();
        var pastTheEnd = mvc.perform(get("/api/staff/categories").param("includeInactive", "false")
                        .param("page", "2").param("size", "50").param("inStock", "PRIVATE_QUERY"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        assertThat(JSON.readTree(defaults.getContentAsString())).as("defaults").isEqualTo(JSON.readTree("""
                {"items":[{"id":"%s","name":"Synthetic supplies","active":false,"productCount":4,
                "version":2}],"page":0,"size":20,"totalItems":1}
                """.formatted(CATEGORY_ID)));
        assertThat(JSON.readTree(pastTheEnd.getContentAsString())).as("explicit filters").isEqualTo(JSON.readTree(
                "{\"items\":[],\"page\":2,\"size\":50,\"totalItems\":1}"));
    }

    @Test
    void productListDefaultsReturnExactlyThePublicSummaryPage() throws Exception {
        when(products.list(null, null, null, false, 0, 20)).thenReturn(new CatalogPage<>(List.of(
                new ProductSummary(PRODUCT_ID, ProductKind.MEDICINE, "Synthetic medicine", "Synthetic brand",
                        "Synthetic compound", "Tablet 5 mg", "Synthetic maker", CATEGORY_ID, "Synthetic supplies",
                        "Strip of 10 tablets", "11.50", null, false, false, ProductStatus.INACTIVE, "11.50", null)), 0, 20, 1));

        var response = mvc.perform(get("/api/staff/products"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(JSON.readTree("""
                {"items":[{"id":"%s","kind":"MEDICINE","name":"Synthetic medicine","brandName":"Synthetic brand",
                "genericName":"Synthetic compound","dosageForm":"Tablet 5 mg","manufacturer":"Synthetic maker",
                "categoryId":"%s","categoryName":"Synthetic supplies","saleUnit":"Strip of 10 tablets",
                "sellingPrice":"11.50","mrp":null,"active":false,"requireValidation":false,"status":"INACTIVE","effectivePrice":"11.50","appliedDiscount":null}],
                "page":0,"size":20,"totalItems":1}
                """.formatted(PRODUCT_ID, CATEGORY_ID)));
    }

    @ParameterizedTest
    @EnumSource(ProductStatus.class)
    void productListPassesEveryStatusAndLiteralSearchFilter(ProductStatus filter) throws Exception {
        when(products.list("Synthetic_%!", CATEGORY_ID, filter, true, 2, 50))
                .thenReturn(new CatalogPage<>(List.of(), 2, 50, 1));
        when(products.list("", null, null, false, 0, 1)).thenReturn(new CatalogPage<>(List.of(), 0, 1, 0));

        var response = mvc.perform(get("/api/staff/products").param("q", "Synthetic_%!")
                        .param("categoryId", CATEGORY_ID.toString().toUpperCase(Locale.ROOT))
                        .param("status", filter.name()).param("reviewRequired", "true")
                        .param("page", "2").param("size", "50").param("inStock", "PRIVATE_QUERY"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(JSON.readTree(
                "{\"items\":[],\"page\":2,\"size\":50,\"totalItems\":1}"));
        mvc.perform(get("/api/staff/products").param("q", "").param("reviewRequired", "false")
                        .param("page", "0").param("size", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.size").value(1));
    }

    @ParameterizedTest(name = "{0}: {1}={2}")
    @MethodSource("invalidListQueries")
    void invalidListQueryIsBoundedBeforeServiceCalls(String route, String key, String value) throws Exception {
        invalid(get("/api/staff/" + route).param(key, value));
    }

    private static Stream<Arguments> invalidListQueries() {
        List<Arguments> cases = new ArrayList<>();
        cases.add(Arguments.of("categories", "page", "-1"));
        cases.add(Arguments.of("categories", "includeInactive", "TRUE"));
        cases.add(Arguments.of("categories", "size", "51"));
        for (String value : List.of("", "-1", "1.5", "2147483648")) cases.add(Arguments.of("products", "page", value));
        for (String value : List.of("0", "51")) cases.add(Arguments.of("products", "size", value));
        for (String value : List.of("", "TRUE")) cases.add(Arguments.of("products", "reviewRequired", value));
        for (String value : List.of("", "active")) cases.add(Arguments.of("products", "status", value));
        for (String value : List.of("", "1-1-1-1-1", " " + CATEGORY_ID)) {
            cases.add(Arguments.of("products", "categoryId", value));
        }
        cases.add(Arguments.of("products", "q", "q".repeat(101)));
        return cases.stream();
    }

    @Test
    void productDetailReturnsExactlyThePublicProductProjection() throws Exception {
        when(products.get(PRODUCT_ID)).thenReturn(product(null, null, false, 0));

        var response = mvc.perform(get("/api/staff/products/{id}", PRODUCT_ID))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(JSON.readTree(PRODUCT_RESPONSE));
    }

    @ParameterizedTest(name = "{0}: [{1}]")
    @MethodSource("malformedPathIds")
    void malformedPathIdIsBoundedBeforeServiceCalls(String route, String id) throws Exception {
        invalid(switch (route) {
            case "product detail" -> get("/api/staff/products/{id}", id);
            case "category update" -> json(put("/api/staff/categories/{id}", id), CATEGORY_UPDATE);
            case "catalog update" -> json(put("/api/staff/products/{id}", id), PRODUCT_UPDATE);
            default -> json(put("/api/staff/products/{id}/pricing", id), PRICING_UPDATE);
        });
    }

    private static Stream<Arguments> malformedPathIds() {
        List<Arguments> cases = new ArrayList<>();
        for (String id : List.of("PRIVATE_PATH", "1-1-1-1-1", "6c1d9a0e2b7f4e118d3a5f0e9b2c7a14",
                " " + PRODUCT_ID, PRODUCT_ID + " ")) {
            cases.add(Arguments.of("product detail", id));
        }
        for (String route : List.of("category update", "catalog update", "pricing update")) {
            cases.add(Arguments.of(route, "1-1-1-1-1"));
        }
        return cases.stream();
    }

    @Test
    void categoryUpdateReturnsExactlyThePublicCategoryProjection() throws Exception {
        when(categories.update(CATEGORY_ID, "Synthetic supplies", false, 2L, ADMIN))
                .thenReturn(new CategoryView(CATEGORY_ID, "Synthetic supplies", false, 4, 3));

        var response = mvc.perform(put("/api/staff/categories/{id}", CATEGORY_ID)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Synthetic supplies\",\"active\":false,\"version\":2}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(JSON.readTree("""
                {"id":"%s","name":"Synthetic supplies","active":false,"productCount":4,"version":3}
                """.formatted(CATEGORY_ID)));
    }

    @ParameterizedTest(name = "{0}: version {1}")
    @CsvSource({"category, 0", "category, 9223372036854775807", "catalog, 0", "catalog, 9223372036854775807",
            "pricing, 0", "pricing, 9223372036854775807"})
    void updatesAcceptAnUppercaseIdAndTheWholeVersionRange(String route, long version) throws Exception {
        String categoryId = CATEGORY_ID.toString().toUpperCase(Locale.ROOT);
        String productId = PRODUCT_ID.toString().toUpperCase(Locale.ROOT);
        MockHttpServletRequestBuilder request;
        if (route.equals("category")) {
            when(categories.update(CATEGORY_ID, "Synthetic supplies", false, version, ADMIN))
                    .thenReturn(new CategoryView(CATEGORY_ID, "Synthetic supplies", false, 4, version));
            request = json(put("/api/staff/categories/{id}", categoryId),
                    changed(CATEGORY_UPDATE, "version", Long.toString(version)));
        } else if (route.equals("catalog")) {
            when(products.updateCatalog(PRODUCT_ID, fields(true), version, ADMIN))
                    .thenReturn(product("11.50", "12.00", true, version));
            request = json(put("/api/staff/products/{id}", productId),
                    changed(PRODUCT_UPDATE, "version", Long.toString(version)));
        } else {
            when(products.updatePricing(eq(PRODUCT_ID), argThat(money -> money != null && money.toString().equals("11.50")),
                    argThat(money -> money != null && money.toString().equals("12.00")), eq(version), eq(ADMIN)))
                    .thenReturn(product("11.50", "12.00", false, version));
            request = json(put("/api/staff/products/{id}/pricing", productId),
                    changed(PRICING_UPDATE, "version", Long.toString(version)));
        }

        var response = mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse();

        assertThat(JSON.readTree(response.getContentAsString()).get("version").longValue()).isEqualTo(version);
    }

    @Test
    void catalogUpdateReturnsExactlyThePublicProductProjection() throws Exception {
        when(products.updateCatalog(PRODUCT_ID, fields(true), 7L, ADMIN))
                .thenReturn(product("11.50", "12.00", true, 8));

        var response = mvc.perform(put("/api/staff/products/{id}", PRODUCT_ID)
                        .contentType(MediaType.APPLICATION_JSON).content(PRODUCT_UPDATE))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        ObjectNode expected = (ObjectNode) JSON.readTree(PRODUCT_RESPONSE);
        expected.put("sellingPrice", "11.50");
        expected.put("effectivePrice", "11.50");
        expected.put("mrp", "12.00");
        expected.put("active", true);
        expected.put("status", "ACTIVE");
        expected.put("version", 8);
        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(expected);
    }

    @Test
    void pricingUpdateConvertsExactDecimalStringsAndReturnsThePublicProductProjection() throws Exception {
        when(products.updatePricing(eq(PRODUCT_ID), argThat(money -> money != null && money.toString().equals("11.50")),
                argThat(money -> money != null && money.toString().equals("12.00")), eq(7L), eq(ADMIN)))
                .thenReturn(product("11.50", "12.00", false, 8));

        var response = mvc.perform(put("/api/staff/products/{id}/pricing", PRODUCT_ID)
                        .contentType(MediaType.APPLICATION_JSON).content(PRICING_UPDATE))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        ObjectNode expected = (ObjectNode) JSON.readTree(PRODUCT_RESPONSE);
        expected.put("sellingPrice", "11.50");
        expected.put("effectivePrice", "11.50");
        expected.put("mrp", "12.00");
        expected.put("status", "INACTIVE");
        expected.put("version", 8);
        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(expected);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("omittedOrNullFields")
    void optionalFieldsMayBeOmittedOrNull(String route, String body, ProductRules.CatalogFields command)
            throws Exception {
        var equipment = new ProductView(PRODUCT_ID, ProductKind.EQUIPMENT, "Synthetic thermometer", null,
                null, null, null, CATEGORY_ID, "Synthetic supplies", "1 piece", null, null, false,
                true, ProductStatus.NEEDS_PRICE, null, 0, NOW, "catalog.admin", List.of(), null, null);
        if (route.startsWith("pricing")) {
            when(products.updatePricing(eq(PRODUCT_ID), argThat(money -> money != null && money.toString().equals("11.50")),
                    argThat(money -> money == null), eq(7L), eq(ADMIN)))
                    .thenReturn(product("11.50", null, false, 8));

            mvc.perform(json(put("/api/staff/products/{id}/pricing", PRODUCT_ID), body))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.sellingPrice").value("11.50"))
                    .andExpect(jsonPath("$.mrp").value(nullValue()));
            return;
        }
        boolean create = route.startsWith("equipment create");
        if (create) {
            when(products.create(PRODUCT_ID, ProductKind.EQUIPMENT, command, ADMIN))
                    .thenReturn(new CatalogCreation<>(equipment, true));
        } else {
            when(products.updateCatalog(PRODUCT_ID, command, 0L, ADMIN)).thenReturn(equipment);
        }

        mvc.perform(json(create ? post("/api/staff/products") : put("/api/staff/products/{id}", PRODUCT_ID), body))
                .andExpect(create ? status().isCreated() : status().isOk())
                .andExpect(jsonPath("$.kind").value("EQUIPMENT"))
                .andExpect(jsonPath("$.brandName").value(nullValue()))
                .andExpect(jsonPath("$.genericName").value(nullValue()))
                .andExpect(jsonPath("$.manufacturer").value(nullValue()))
                .andExpect(jsonPath("$.dosageForm").value(nullValue()))
                .andExpect(jsonPath("$.description").value(nullValue()))
                .andExpect(jsonPath("$.requireValidation").value(true));
    }

    private static Stream<Arguments> omittedOrNullFields() {
        var command = new ProductRules.CatalogFields("Synthetic thermometer", null, null, null, null,
                "1 piece", null, CATEGORY_ID, true, false);
        String update = """
                {"name":"Synthetic thermometer","saleUnit":"1 piece","categoryId":"%s",
                "requireValidation":true,"active":false,"version":0}
                """.formatted(CATEGORY_ID);
        String explicitNulls = update;
        for (String field : List.of("brandName", "genericName", "manufacturer", "dosageForm", "description")) {
            explicitNulls = changed(explicitNulls, field, "null");
        }
        String create = """
                {"id":"%s","kind":"EQUIPMENT","name":"Synthetic thermometer","saleUnit":"1 piece",
                 "categoryId":"%s","requireValidation":true}
                """.formatted(PRODUCT_ID, CATEGORY_ID);
        return Stream.of(Arguments.of("catalog update, optional fields omitted", update, command),
                Arguments.of("catalog update, optional fields null", explicitNulls, command),
                Arguments.of("equipment create without medicine and optional fields", create, command),
                Arguments.of("pricing, mrp omitted", removed(PRICING_UPDATE, "mrp"), null),
                Arguments.of("pricing, mrp null", changed(PRICING_UPDATE, "mrp", "null"), null));
    }

    @ParameterizedTest(name = "{0}: {1}")
    @MethodSource("serviceFailures")
    void serviceFailuresKeepTheBoundedErrorContract(String route, RuntimeException failure,
                                                    String code, int httpStatus, String message) throws Exception {
        MockHttpServletRequestBuilder request;
        if (route.equals("product detail")) {
            when(products.get(PRODUCT_ID)).thenThrow(failure);
            request = get("/api/staff/products/{id}", PRODUCT_ID);
        } else if (route.equals("category update")) {
            when(categories.update(CATEGORY_ID, "Synthetic supplies", false, 2L, ADMIN)).thenThrow(failure);
            request = json(put("/api/staff/categories/{id}", CATEGORY_ID), CATEGORY_UPDATE);
        } else if (route.equals("catalog update")) {
            when(products.updateCatalog(PRODUCT_ID, fields(true), 7L, ADMIN)).thenThrow(failure);
            request = json(put("/api/staff/products/{id}", PRODUCT_ID), PRODUCT_UPDATE);
        } else {
            when(products.updatePricing(eq(PRODUCT_ID), any(Money.class), any(Money.class), eq(7L), eq(ADMIN)))
                    .thenThrow(failure);
            request = json(put("/api/staff/products/{id}/pricing", PRODUCT_ID), PRICING_UPDATE);
        }

        var response = mvc.perform(request.header("X-Request-ID", "PRIVATE_CALLER_ID"))
                .andExpect(status().is(httpStatus))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();
        String requestId = response.getHeader("X-Request-ID");
        assertThat(requestId).matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(JSON.readTree("""
                {"code":"%s","message":"%s","requestId":"%s"}
                """.formatted(code, message, requestId)));
    }

    private static Stream<Arguments> serviceFailures() {
        return Stream.of(
                Arguments.of("product detail", new CatalogNotFoundException(), "NOT_FOUND", 404,
                        "The requested resource was not found."),
                Arguments.of("category update", new CategoryNameTakenException(), "CATEGORY_NAME_TAKEN", 409,
                        "A category with this name already exists."),
                Arguments.of("catalog update", new StaleUpdateException(), "STALE_UPDATE", 409,
                        "This record changed after you opened it. Reload and try again."),
                Arguments.of("catalog update", new PriceRequiredException(), "PRICE_REQUIRED", 409,
                        "Add a price before activating this product."),
                Arguments.of("pricing update", new InvalidCatalogException("PRIVATE_DOMAIN"), "INVALID_REQUEST", 400,
                        "The request is invalid."));
    }

    @Test
    void creatingACategoryReturns201AndARetryReturns200() throws Exception {
        when(categories.create(CATEGORY_ID, "Synthetic supplies", ADMIN))
                .thenReturn(new CatalogCreation<>(new CategoryView(CATEGORY_ID, "Synthetic supplies", true, 0, 0), true))
                .thenReturn(new CatalogCreation<>(new CategoryView(CATEGORY_ID, "Synthetic supplies", false, 4, 2), false));

        var created = mvc.perform(json(post("/api/staff/categories"), CATEGORY_CREATE))
                .andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        assertThat(JSON.readTree(created.getContentAsString())).isEqualTo(JSON.readTree("""
                {"id":"%s","name":"Synthetic supplies","active":true,"productCount":0,"version":0}
                """.formatted(CATEGORY_ID)));
        mvc.perform(json(post("/api/staff/categories"), CATEGORY_CREATE))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.active").value(false))
                .andExpect(jsonPath("$.productCount").value(4))
                .andExpect(jsonPath("$.version").value(2));
    }

    @Test
    void creatingAMedicineReturns201AndARetryReturns200() throws Exception {
        when(products.create(PRODUCT_ID, ProductKind.MEDICINE, fields(false), ADMIN))
                .thenReturn(new CatalogCreation<>(product(null, null, false, 0), true))
                .thenReturn(new CatalogCreation<>(product("11.50", "12.00", true, 7), false));

        var created = mvc.perform(json(post("/api/staff/products"), PRODUCT_CREATE))
                .andExpect(status().isCreated())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();

        assertThat(JSON.readTree(created.getContentAsString())).isEqualTo(JSON.readTree(PRODUCT_RESPONSE));
        mvc.perform(json(post("/api/staff/products"), PRODUCT_CREATE))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.sellingPrice").value("11.50"))
                .andExpect(jsonPath("$.mrp").value("12.00"))
                .andExpect(jsonPath("$.active").value(true))
                .andExpect(jsonPath("$.status").value("ACTIVE"))
                .andExpect(jsonPath("$.version").value(7));
    }

    // One parser stands behind each rule, so a rule has one row; every route keeps its own required fields.
    @ParameterizedTest(name = "{0}: {1}")
    @MethodSource("invalidBodies")
    void invalidBodyIsBoundedBeforeServiceCalls(String route, String rule, String body) throws Exception {
        invalid(json(switch (route) {
            case "category create" -> post("/api/staff/categories");
            case "category update" -> put("/api/staff/categories/{id}", CATEGORY_ID);
            case "product create" -> post("/api/staff/products");
            case "catalog update" -> put("/api/staff/products/{id}", PRODUCT_ID);
            default -> put("/api/staff/products/{id}/pricing", PRODUCT_ID);
        }, body));
    }

    private static Stream<Arguments> invalidBodies() {
        List<Arguments> cases = new ArrayList<>();
        // unknown and server-owned keys
        unknownKeys(cases, "catalog update", PRODUCT_UPDATE, "sellingPrice", "mrp", "stock", "id", "kind");
        unknownKeys(cases, "pricing", PRICING_UPDATE, "active", "name");
        unknownKeys(cases, "product create", PRODUCT_CREATE, "version", "sellingPrice", "mrp", "status");
        row(cases, "product create", "active false", changed(PRODUCT_CREATE, "active", "false"));
        unknownKeys(cases, "category create", CATEGORY_CREATE, "active", "version");
        unknownKeys(cases, "category update", CATEGORY_UPDATE, "productCount");
        // required fields
        missing(cases, "category create", CATEGORY_CREATE, "id", "name");
        missing(cases, "category update", CATEGORY_UPDATE, "name", "active", "version");
        missing(cases, "product create", PRODUCT_CREATE, "id", "kind", "name", "categoryId", "saleUnit",
                "requireValidation", "genericName", "dosageForm");
        missing(cases, "catalog update", PRODUCT_UPDATE, "name", "saleUnit", "categoryId", "active",
                "requireValidation", "version");
        missing(cases, "pricing", PRICING_UPDATE, "sellingPrice", "version");
        // typed fields, once for each reader
        row(cases, "category create", "text null", changed(CATEGORY_CREATE, "name", "null"));
        row(cases, "category create", "text as a number", changed(CATEGORY_CREATE, "name", "1"));
        row(cases, "category update", "boolean null", changed(CATEGORY_UPDATE, "active", "null"));
        row(cases, "category update", "boolean as text", changed(CATEGORY_UPDATE, "active", "\"false\""));
        // the two create routes each parse the body id themselves
        row(cases, "category create", "short id", changed(CATEGORY_CREATE, "id", "\"1-1-1-1-1\""));
        row(cases, "product create", "short id", changed(PRODUCT_CREATE, "id", "\"1-1-1-1-1\""));
        row(cases, "product create", "categoryId null", changed(PRODUCT_CREATE, "categoryId", "null"));
        row(cases, "product create", "short UUID", changed(PRODUCT_CREATE, "categoryId", "\"1-1-1-1-1\""));
        for (String kind : List.of("medicine", "UNKNOWN")) {
            row(cases, "product create", "kind " + kind, changed(PRODUCT_CREATE, "kind", JSON.writeValueAsString(kind)));
        }
        for (String value : List.of("null", "-1", "0.0", "\"0\"", "9223372036854775808")) {
            row(cases, "catalog update", "version " + value, changed(PRODUCT_UPDATE, "version", value));
        }
        // body shape
        for (String body : List.of("null", "[]", "", "{broken")) {
            row(cases, "category create", "body [" + body + "]", body);
        }
        // money; the other formats are in MoneyTest
        row(cases, "pricing", "price as a number", changed(PRICING_UPDATE, "sellingPrice", "11.50"));
        row(cases, "pricing", "mrp as a number", changed(PRICING_UPDATE, "mrp", "12"));
        row(cases, "pricing", "price 0", changed(PRICING_UPDATE, "sellingPrice", "\"0\""));
        row(cases, "pricing", "mrp 1.005", changed(PRICING_UPDATE, "mrp", "\"1.005\""));
        return cases.stream();
    }

    private static void unknownKeys(List<Arguments> cases, String route, String body, String... keys) {
        for (String key : keys) row(cases, route, "unknown key " + key, changed(body, key, "\"PRIVATE_BODY\""));
    }

    private static void missing(List<Arguments> cases, String route, String body, String... fields) {
        for (String field : fields) row(cases, route, "missing " + field, removed(body, field));
    }

    private static void row(List<Arguments> cases, String route, String rule, String body) {
        cases.add(Arguments.of(route, rule, body));
    }

    private static MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, String body) {
        return request.contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private void invalid(MockHttpServletRequestBuilder request) throws Exception {
        var response = mvc.perform(request.header("X-Request-ID", "PRIVATE_CALLER_ID"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andReturn().getResponse();
        String requestId = response.getHeader("X-Request-ID");
        assertThat(requestId).matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
        assertThat(JSON.readTree(response.getContentAsString())).isEqualTo(JSON.readTree("""
                {"code":"INVALID_REQUEST","message":"The request is invalid.","requestId":"%s"}
                """.formatted(requestId)));
        verifyNoInteractions(categories, products);
    }

    private static String changed(String body, String field, String value) {
        ObjectNode object = (ObjectNode) JSON.readTree(body);
        object.set(field, JSON.readTree(value));
        return JSON.writeValueAsString(object);
    }

    private static String removed(String body, String field) {
        ObjectNode object = (ObjectNode) JSON.readTree(body);
        object.remove(field);
        return JSON.writeValueAsString(object);
    }

    private static ProductRules.CatalogFields fields(boolean active) {
        return new ProductRules.CatalogFields("Synthetic medicine", "Synthetic brand", "Synthetic compound",
                "Synthetic maker", "Tablet 5 mg", "Strip of 10 tablets", "Synthetic description", CATEGORY_ID, false, active);
    }

    private static ProductView product(String sellingPrice, String mrp, boolean active, long version) {
        return new ProductView(PRODUCT_ID, ProductKind.MEDICINE, "Synthetic medicine", "Synthetic brand",
                "Synthetic compound", "Tablet 5 mg", "Synthetic maker", CATEGORY_ID, "Synthetic supplies",
                "Strip of 10 tablets", sellingPrice, mrp, active, false,
                active ? ProductStatus.ACTIVE : sellingPrice == null ? ProductStatus.NEEDS_PRICE : ProductStatus.INACTIVE,
                "Synthetic description", version, NOW, "catalog.admin", List.of(new ProductHistory(NOW,
                "catalog.admin", ProductChangeType.CREATED, null, null, null, null, null, false, null)), sellingPrice, null);
    }
}
