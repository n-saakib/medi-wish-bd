# `CurrentPasswordAttemptLimitTest.java`

Source: [`src/test/java/bd/mediwish/auth/CurrentPasswordAttemptLimitTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/CurrentPasswordAttemptLimitTest.java)

Unit test of the `CurrentPasswordAttemptLimit` rules: another check is allowed with no row, with fewer than the maximum attempts, and from exactly the window's end instant, not one millisecond before; a wrong attempt starts a window with one attempt, increments an open one, and restarts an expired one.
