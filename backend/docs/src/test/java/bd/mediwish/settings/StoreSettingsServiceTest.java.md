# `StoreSettingsServiceTest.java`

Source: [`src/test/java/bd/mediwish/settings/StoreSettingsServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/settings/StoreSettingsServiceTest.java)

Ticket 32 U1 for [`StoreSettingsService`](../../../../../main/java/bd/mediwish/settings/StoreSettingsService.java.md): a change writes the value, the microsecond time and the Admin under the row lock; the same value writes nothing; the read answers the stored value. 3 tests.

Ticket 38 U-B3: a cutoff change locks, then reads the clock, then updates and writes the audit row with the old and new value, actor, `now` and request id (`InOrder`); the same value writes nothing and reads no clock; the setting read returns the newest 20 changes; `cutoffForCancel()` outside a transaction throws `IllegalTransactionStateException` through a real Spring transaction proxy.
