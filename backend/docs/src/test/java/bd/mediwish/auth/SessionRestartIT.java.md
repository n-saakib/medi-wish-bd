# `SessionRestartIT.java`

Source: [`src/test/java/bd/mediwish/auth/SessionRestartIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/SessionRestartIT.java)

## Purpose

The one restart test for sign-in and account state (tags `integration`, `recovery`, `regression`). It runs its own application with `MovableAddressChangeCalendar`, stores six kinds of state, each with its own User, restarts once and checks every group, so one broken group does not hide another:

| Group | After the restart |
| --- | --- |
| Sessions | the active token works; the logged-out one is refused; the used cookie counts as a replay and revokes its family |
| Profile | same fields and version; the new mobile signs in and the old one does not |
| Addresses | same rows, versions, allowance and change times; the first create sent again is `200` and adds no change row |
| Recovery (I1-06) | the recorded command replays without its code; the code then completes recovery |
| Admin audit | the same profile; the earlier audit row is unchanged and the new read adds one |
| Role change with a lost answer | the same command is `200` with one change row and the newer session lives; a different role with the old version is `409 STALE_UPDATE` |

Captured logs are checked for tracked secrets.
