# ProfileServiceTest

Exercises the read of the caller's own projection, validated changes, missing callers, Dhaka date boundaries, the normalized no-op, stale and closing precedence, duplicate ownership and the database uniqueness fallback.

Contact changes: an email or mobile change confirms the current password once, then checks uniqueness, applies, bumps the version and reports the changed contacts to `ContactChangeSecurity`. A wrong or missing password refuses the change before ownership checks or mutation; a taken mobile or email is refused after the password without changing the profile; an invalid or missing mobile is rejected before any password check; a stale mobile change or name-only save is refused before the password and ownership checks. An unchanged mobile (even with surrounding spaces) and name or date-of-birth edits need no password, and a later date-of-birth-only save is stored with the next version, and so is clearing the full name and date of birth.
