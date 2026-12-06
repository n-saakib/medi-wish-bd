# `AdminAccountRecoveryControllerTest.java`

Source: [`src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/admin/AdminAccountRecoveryControllerTest.java)

Unit and standalone MockMvc tests of `AdminAccountRecoveryController`: the strict command body (extra keys such as `otp`, missing or wrong-typed keys, bad UUIDs, unknown or lower-case enums, blank or 129-character passwords) and bad path ids are refused before the service; exact values are forwarded (a 128-character password is allowed); both routes answer `no-store` with the documented JSON keys; a non-JSON command is `400`.
