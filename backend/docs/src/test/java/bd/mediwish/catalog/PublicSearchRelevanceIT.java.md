# `PublicSearchRelevanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PublicSearchRelevanceIT.java)

## Purpose

Ticket 19 relevance on the about-500-Product synthetic catalog (e2e test plan 8.2). Tag: `integration`. One test runs every query as a table row, each within the catalog's category: exact, prefix, typo, brand, generic and manufacturer queries find their probes in order with no filler row above them, and an unrelated query finds nothing. All failing rows are reported together. The end-of-word typo `seclu` replaces `seklo`, which scores 0.333, below the 0.45 threshold.
