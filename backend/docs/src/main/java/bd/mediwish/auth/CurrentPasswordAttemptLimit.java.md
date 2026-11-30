# `CurrentPasswordAttemptLimit.java`

Source: [CurrentPasswordAttemptLimit.java](../../../../../../../src/main/java/bd/mediwish/auth/CurrentPasswordAttemptLimit.java)

Package-private JPA mapping of `current_password_attempt_limits`: one row per User (`user_id` primary key) holding the start of the open window and the count of wrong current-password attempts in it. A correct password deletes the row, so no row means no recent failure.

`allows(limit, now, maximum, window)` permits a check when there is no row, the window has ended, or fewer than `maximum` wrong attempts are counted. `afterWrongAttempt(userId, previous, now, window)` starts a new one-attempt window when needed, otherwise increments the managed row. The row holds no password, hash or contact value.
