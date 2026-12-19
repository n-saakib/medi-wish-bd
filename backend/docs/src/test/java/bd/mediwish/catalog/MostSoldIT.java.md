# `MostSoldIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldIT.java)

Ticket 49 E2E-49-10 and E2E-49-11 (tags `integration`, `contract`, `regression`), written test-first on real PostgreSQL 18, one schema with Seed M and a fixed method order: the empty contract before any run (`200`, empty lists, all-null staff dates), a run over non-qualifying Orders only, the exact ranking on both reads after a run at `T0`, a rerun that does not accumulate, the privacy of the public body (card keys only, no units, no Order data), reads that write nothing and run no job, public/staff parity, and the two window moves (`T0 + 1 d`, `T0 + 31 d`) last; the staff window is asserted as the inclusive Dhaka dates (`2026-11-13` … `2026-12-12` after the run at `T0`, `2026-12-14` … `2027-01-12` after the run a month later).
