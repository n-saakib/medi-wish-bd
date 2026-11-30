# `ProfileEdit.java`

Source: [`ProfileEdit.java`](../../../../../../../src/main/java/bd/mediwish/user/ProfileEdit.java)

The required editable profile fields (full name, email, mobile, date of birth and version), plus optional `currentPassword`, which the service requires when the email or mobile changes. Diagnostics print only the version; no password or contact value is exposed. The controller checks JSON shape and types; `ProfileRules` normalizes and validates the values before a service compares them with persisted state.
