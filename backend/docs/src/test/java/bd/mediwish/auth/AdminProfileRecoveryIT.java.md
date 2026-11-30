# AdminProfileRecoveryIT.java

Source: [src/test/java/bd/mediwish/auth/AdminProfileRecoveryIT.java](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileRecoveryIT.java)

## Purpose and boundaries

Real HTTP/PostgreSQL integration, regression and recovery coverage without production adapters. Two independently signed-in Admins read one profile concurrently, receive the exact detail projection and identical data, and each successful request retains its own audit event.

A synchronized start launches twelve owner profile edits alongside twenty-four Admin reads. Each edit uses the owner-aware Ticket 11 request helper, preserving stored email policy. Every observed name belongs to its returned profile version, including the unnamed registration version and the final version. Assertions avoid printing synthetic names; names and credentials are tracked for captured-log privacy checks.

Application restart reuses the same guarded schema and configuration: the valid session still reads identical detail, and the pre-restart and post-restart audit rows both persist. Class cleanup closes the application and isolated schema; captured output is checked after every test. These cases exercise existing read/audit transactions and introduce no production guard or helper.
