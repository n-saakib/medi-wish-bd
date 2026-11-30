# `CurrentPasswordAttemptLimitRepository.java`

Source: [CurrentPasswordAttemptLimitRepository.java](../../../../../../../src/main/java/bd/mediwish/auth/CurrentPasswordAttemptLimitRepository.java)

Spring Data repository for `CurrentPasswordAttemptLimit`, keyed by User ID. `findByIdForUpdate` reads the counter with `PESSIMISTIC_WRITE`; the caller already holds the User row lock, so concurrent profile changes of one User serialize on the User first and the counter is read and updated consistently. No pruning job exists: each User has at most one row and a correct password deletes it.
