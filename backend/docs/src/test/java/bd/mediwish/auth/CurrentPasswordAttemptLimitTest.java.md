# `CurrentPasswordAttemptLimitTest.java`

Source: [`src/test/java/bd/mediwish/auth/CurrentPasswordAttemptLimitTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/CurrentPasswordAttemptLimitTest.java)

Unit test of the `CurrentPasswordAttemptLimit` rules: no row or fewer than the maximum attempts allows another check; an exhausted window blocks until exactly its end instant; a wrong attempt starts a window with one attempt, increments an open one, and restarts an expired one.
