# ProfileServiceTest

Exercises owner-only projection, validated changes, missing callers, Dhaka date boundaries, normalized no-op and stale/closing precedence, duplicate ownership and the database uniqueness fallback.

Contact changes: an email or mobile change confirms the current password, then checks uniqueness, applies, bumps the version and reports the change to `ContactChangeSecurity`; changing both reports both. A wrong or missing password refuses the change before ownership checks or mutation; a taken mobile is refused after the password without changing the profile; an invalid or missing mobile is rejected before any password check; a stale version is refused before the password check; an unchanged mobile (even with surrounding spaces) and name or date-of-birth edits need no password.
