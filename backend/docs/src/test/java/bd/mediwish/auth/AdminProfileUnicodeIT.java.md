# `AdminProfileUnicodeIT.java`

Source: [`src/test/java/bd/mediwish/auth/AdminProfileUnicodeIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileUnicodeIT.java)

## Purpose

UTF8-only real HTTP round-trip of Bengali full name, recipient, address line and city created through owner APIs. Checks exact Admin projection keys and literal non-Latin username search with empty results.

A PER_CLASS BeforeAll assumption aborts the class on non-UTF8 before its per-test privacy hook could require a logged request; AfterAll still closes the owned app/schema. Cluster 55433 is the required execution gate. Tracked fixtures and captured-output assertions keep values out of logs.
