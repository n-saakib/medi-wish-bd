# `AccountRecoveryCheck.java`

Source: [`src/main/java/bd/mediwish/auth/AccountRecoveryCheck.java`](../../../../../../../src/main/java/bd/mediwish/auth/AccountRecoveryCheck.java)

JPA mapping of one `account_recovery_checks` row (changeset `024-account-recovery`). The row is both the audit record of an Admin's identity check and, while `codeHash` is set, the Customer's one live recovery code. Nested enums `Method` (`VIDEO_CALL`, `IN_PERSON`) and `Outcome` (`VERIFIED`, `NOT_VERIFIED`) are the wire and column values.

Every column is `updatable = false` except the code state: `code_hash` (`CHAR(64)`, mapped with `@JdbcTypeCode(CHAR)` and `columnDefinition = "char(64)"` like `CatalogImport.fileSha256`), `wrong_codes` (`SMALLINT`, a `short` field so schema validation passes) and `completed_at`. There are no setters for the immutable columns.

- `endCode()` sets the hash to null (consumed, replaced, voided or found expired); the expiry stays as history.
- `countWrongCode()` adds one wrong code; the fifth ends the code.
- `complete(at)` ends the code and sets `completed_at`.

The plaintext code is never a field. Accessors are package-private; only `AccountRecoveryService` and the rules read them.
