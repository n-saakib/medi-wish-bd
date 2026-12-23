# `ProfileController.java`

Source: [`src/main/java/bd/mediwish/user/ProfileController.java`](../../../../../../../src/main/java/bd/mediwish/user/ProfileController.java)

## Purpose and contract

The signed-in caller alone reads and updates their full profile through `GET` and `PUT /api/user/me/profile`. There is no user ID in the URL. Both return `ProfileView{username, fullName, mobile, email, dateOfBirth, accountState, version}`.

## Input boundary

Jackson reads a JSON tree; the controller checks the exact property set and JSON token types before constructing `ProfileEdit`. The keys `fullName`, `email`, `mobile`, `dateOfBirth` and `version` are required; optional text and date values may be `null`, and `mobile` must be a string. An optional `currentPassword` key accepts only a string or `null`, at most 128 UTF-16 characters. Its bytes are preserved, never normalized or included in diagnostics. Unknown, missing-required, coerced and oversized fields fail with `400 INVALID_REQUEST` before the profile transaction. `version` is a nonnegative JSON integer that fits a Java long, never a fractional number, boolean or string. Dates have exactly `yyyy-MM-dd` syntax and use strict `LocalDate.parse`.

Field normalization, account-state checks, stale versions, the current-password check and uniqueness run in `ProfileService` after the caller's row lock. The update passes both the authenticated User and session IDs so an email or mobile change keeps the submitting session.

## Verification

`ProfileControllerTest` exercises this MVC boundary; `UserProfileIT` covers it over HTTP and PostgreSQL.
