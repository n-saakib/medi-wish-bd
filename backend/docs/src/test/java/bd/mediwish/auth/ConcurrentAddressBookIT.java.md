# ConcurrentAddressBookIT.java

Source: [src/test/java/bd/mediwish/auth/ConcurrentAddressBookIT.java](../../../../../../../src/test/java/bd/mediwish/auth/ConcurrentAddressBookIT.java).

Ticket 12 races (`integration`, `recovery`) on the real application and a PostgreSQL 18 schema with `MovableAddressChangeCalendar`. Synthetic values only.

- Two creates or two edits waiting on the User row lock pass the book size or the weekly limit only once: one is saved, the other refused (PostgreSQL blocking-chain observation, direct service calls).
- Concurrent creates into an empty book leave exactly one default.
- A removal of the default racing a default move, twenty times, never leaves zero or two defaults; two default moves racing both apply (E2E-12-41).
- Two edits, or two removals, of one address at one version admit exactly one winner; the other is refused.
- A closure committed while a create waits prevents the write; a failed commit leaves no row and the retry succeeds once.

Gates release within the datasource socket timeout.
