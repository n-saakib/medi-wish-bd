package bd.mediwish.catalog;

import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ProductRepository extends JpaRepository<Product, UUID> {
    interface ProductName {
        UUID getProductId();
        String getName();
    }

    @Query("select p.id as productId, p.name as name from Product p where p.id in :ids")
    List<ProductName> findNamesById(@Param("ids") Collection<UUID> ids);

    @Query("select count(p) from Product p where p.category.id = :categoryId and p.active = true "
            + "and p.sellingPrice is not null")
    long countListed(@Param("categoryId") UUID categoryId);

    @Query("select p from Product p join fetch p.category c where c.id = :categoryId and p.active = true "
            + "and p.sellingPrice is not null order by lower(p.name), p.id")
    List<Product> findListed(@Param("categoryId") UUID categoryId, Pageable page);

    @Query("select p from Product p join fetch p.category where p.id = :id and p.active = true "
            + "and p.sellingPrice is not null")
    Optional<Product> findListedById(@Param("id") UUID id);

    /** Listed Products with a date-active Discount on them or on their Category. CurrentPrices decides which apply. */
    @Query("select p from Product p join fetch p.category c where p.active = true and p.sellingPrice is not null "
            + "and exists (select d.id from Discount d where d.endedAt is null and d.startsOn <= :today "
            + "and (d.endsOn is null or d.endsOn >= :today) and (d.productId = p.id or d.categoryId = c.id))")
    List<Product> findDiscountCandidates(@Param("today") LocalDate today);

    /**
     * The listed ids' Products with their category, so building a card loads nothing lazily. Read by search cards
     * (one result page) and by the guest cart quote, which also needs the inactive and unpriced ones it is sent.
     */
    @Query("select p from Product p join fetch p.category where p.id in :ids")
    List<Product> findWithCategoryByIdIn(@Param("ids") Collection<UUID> ids);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from Product p where p.id = :id")
    Optional<Product> findByIdForUpdate(@Param("id") UUID id);

    @Query(value = "select p from Product p join fetch p.category c where "
            + "(:pattern is null or lower(p.name) like :pattern escape '!' "
            + "or lower(coalesce(p.brandName, '')) like :pattern escape '!' "
            + "or lower(coalesce(p.genericName, '')) like :pattern escape '!') "
            + "and (:categoryId is null or c.id = :categoryId) "
            + "and (:status is null or :status = 'ACTIVE' and p.active = true "
            + "or :status = 'INACTIVE' and p.active = false and p.sellingPrice is not null "
            + "or :status = 'NEEDS_PRICE' and p.active = false and p.sellingPrice is null) "
            + "and (:reviewRequired is null or p.requireValidation = :reviewRequired) "
            + "order by lower(p.name), p.id",
            countQuery = "select count(p) from Product p where "
                    + "(:pattern is null or lower(p.name) like :pattern escape '!' "
                    + "or lower(coalesce(p.brandName, '')) like :pattern escape '!' "
                    + "or lower(coalesce(p.genericName, '')) like :pattern escape '!') "
                    + "and (:categoryId is null or p.category.id = :categoryId) "
                    + "and (:status is null or :status = 'ACTIVE' and p.active = true "
                    + "or :status = 'INACTIVE' and p.active = false and p.sellingPrice is not null "
                    + "or :status = 'NEEDS_PRICE' and p.active = false and p.sellingPrice is null) "
                    + "and (:reviewRequired is null or p.requireValidation = :reviewRequired)")
    Page<Product> search(@Param("pattern") String pattern, @Param("categoryId") UUID categoryId,
                         @Param("status") String status, @Param("reviewRequired") Boolean reviewRequired,
                         Pageable page);

    @Modifying
    @Query(value = "insert into products (id, kind, name, brand_name, generic_name, manufacturer, "
            + "dosage_form, sale_unit, description, category_id, selling_price, mrp, active, "
            + "require_validation, version, created_at, updated_at, created_by, updated_by) "
            + "select :id, :kind, :name, :brand, :generic, :manufacturer, :dosage, :saleUnit, "
            + ":description, c.id, null, null, false, :requireValidation, 0, :now, :now, :actor, :actor "
            + "from product_categories c where c.id = :categoryId and c.active = true "
            + "on conflict (id) do nothing", nativeQuery = true)
    int insertIfAbsent(@Param("id") UUID id, @Param("kind") String kind,
                       @Param("name") String name, @Param("brand") String brand,
                       @Param("generic") String generic, @Param("manufacturer") String manufacturer,
                       @Param("dosage") String dosage, @Param("saleUnit") String saleUnit,
                       @Param("description") String description, @Param("categoryId") UUID categoryId,
                       @Param("requireValidation") boolean requireValidation,
                       @Param("actor") UUID actor, @Param("now") Instant now);

    /** One row per listed Product that is in the category (when given): its current price, match flags and score. */
    String SEARCH_SCORED = """
            select p.id, p.name,
              p.selling_price - coalesce((
                select max(x.saving) from (
                  select case when d.kind = 'FLAT' then d.amount
                              else round(p.selling_price * d.percent / 100, 2) end as saving
                  from discounts d
                  where d.ended_at is null and d.starts_on <= :today
                    and (d.ends_on is null or d.ends_on >= :today)
                    and (d.product_id = p.id or d.category_id = p.category_id)) x
                where x.saving > 0 and x.saving < p.selling_price), 0) as price,
              lower(p.name) like :prefix escape '\\' as name_prefix,
              (lower(p.name) like :contains escape '\\'
                or lower(coalesce(p.brand_name, '')) like :contains escape '\\'
                or lower(coalesce(p.generic_name, '')) like :contains escape '\\') as main_contains,
              (lower(coalesce(p.manufacturer, '')) like :contains escape '\\'
                or (cast(:searchDescription as boolean)
                    and lower(coalesce(p.description, '')) like :contains escape '\\')) as other_contains,
              greatest(word_similarity(:q, p.name), word_similarity(:q, coalesce(p.brand_name, '')),
                       word_similarity(:q, coalesce(p.generic_name, '')),
                       word_similarity(:q, coalesce(p.manufacturer, ''))) as score
            from products p
            where p.active and p.selling_price is not null
              and (cast(:categoryId as text) is null or p.category_id = cast(:categoryId as uuid))
            """;

    /** Adds the tier (1 best … 4 fuzzy, null = no match) and applies the price bounds. */
    String SEARCH_MATCHES = "select s.id, s.name, s.price, s.score, "
            + "case when s.name_prefix then 1 when s.main_contains then 2 when s.other_contains then 3 "
            + "when cast(:fuzzy as boolean) and s.score >= cast(:threshold as real) then 4 end as tier "
            + "from (" + SEARCH_SCORED + ") s";

    String SEARCH_FILTER = " where m.tier is not null "
            + "and (cast(:minPrice as text) is null or m.price >= cast(:minPrice as numeric)) "
            + "and (cast(:maxPrice as text) is null or m.price <= cast(:maxPrice as numeric))";

    /** Ranked ids of one search page: Best match (tier, fuzzy score) or current price, then lower(name), then id. */
    @Query(value = "select m.id from (" + SEARCH_MATCHES + ") m" + SEARCH_FILTER
            + " order by case when :sort = 'PRICE_ASC' then m.price end asc, "
            + "case when :sort = 'PRICE_DESC' then m.price end desc, "
            + "case when :sort = 'BEST_MATCH' then m.tier end asc, "
            + "case when :sort = 'BEST_MATCH' and m.tier = 4 then m.score end desc, "
            + "lower(m.name), m.id limit :limit offset :offset", nativeQuery = true)
    List<UUID> searchListedIds(@Param("q") String q, @Param("prefix") String prefix, @Param("contains") String contains,
            @Param("fuzzy") boolean fuzzy, @Param("searchDescription") boolean searchDescription,
            @Param("threshold") double threshold, @Param("categoryId") String categoryId,
            @Param("minPrice") String minPrice, @Param("maxPrice") String maxPrice, @Param("today") LocalDate today,
            @Param("sort") String sort, @Param("limit") int limit, @Param("offset") int offset);

    /** Number of listed Products the same search and filters match. */
    @Query(value = "select count(*) from (" + SEARCH_MATCHES + ") m" + SEARCH_FILTER, nativeQuery = true)
    long countSearchListed(@Param("q") String q, @Param("prefix") String prefix, @Param("contains") String contains,
            @Param("fuzzy") boolean fuzzy, @Param("searchDescription") boolean searchDescription,
            @Param("threshold") double threshold, @Param("categoryId") String categoryId,
            @Param("minPrice") String minPrice, @Param("maxPrice") String maxPrice, @Param("today") LocalDate today);
}
