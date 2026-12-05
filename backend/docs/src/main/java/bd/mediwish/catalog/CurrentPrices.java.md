# `CurrentPrices.java`

Shared current-pricing boundary for one Product, active public Product or a bounded Product page. Reads Products and candidates in a repeatable-read transaction, captures today once, fetches candidates once per batch, and omits unpriced Products. Category matching uses current membership; the Ticket 23 guest cart quote (`PublicCartService`) reads it through `forProducts(listed, today)`; later Order consumers copy the immutable EffectivePrice.
