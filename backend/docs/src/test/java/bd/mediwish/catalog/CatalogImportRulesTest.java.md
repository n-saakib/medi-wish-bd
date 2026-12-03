# CatalogImportRulesTest.java

Unit tests of header mapping (missing, unknown and extra columns, and a complete header with one column repeated, which only the repeat check refuses) and every row rule: each problem code, the check order and first code per column, kind and category handling, Admin pricing, Moderator price cells never validated or applied (a numerically equal cell such as `10.000` is not counted as ignored), a shortened problem Product name that never splits a surrogate pair, unchanged/stale detection, duplicate ids and the row limit. Fixtures are synthetic ASCII.
