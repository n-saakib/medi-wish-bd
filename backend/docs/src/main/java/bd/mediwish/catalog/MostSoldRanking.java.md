# `MostSoldRanking.java`

Reads of the stored ranking and its run record (Ticket 49 D7, D8), shared by the public card read and the staff read.

- `TOP`: the stored rows joined to `products`, listed only (`active` and a selling price), ordered `units DESC, product_id`, limited by `:limit`. `SIZE` is 10, inside ADR12's 8-12 range. Rows are filtered when read, not when calculated, so a deactivated Product disappears at once and returns at its stored rank when reactivated. It selects `name` and `sale_unit` too; the public read ignores them and loads its cards from the Product entities.
- `RUN`: row 1 of `most_sold_runs` as three instants, all null before the first run.

`EntityManager` native queries (not Spring Data) keep each read a countable single statement. Package-private; the staff service and `PublicCatalogService` are its only users.
