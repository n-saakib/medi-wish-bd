# `MostSoldScheduleIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldScheduleIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldScheduleIT.java)

Ticket 49 E2E-49-22 (tags `integration`, `contract`, `recovery`), written test-first: `runIfDue` before `run-at` does nothing and at `run-at` runs; a second call the same day at a later instant returns `false` and changes nothing (the later instant makes the check sound); a rerun after a date reset gives identical rows; a 22:00 run uses the 03:00 window; the next day moves the window; a stored date later than today skips; and the poll path (real clock, worker on, `run-at=00:00`, `PT1S`) runs once per business date with `computed_at` stable over three ticks, defaults restored in `finally`.
