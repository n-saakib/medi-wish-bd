# `src/lib/adminProfiles.ts`

Source: [source](../../../src/lib/adminProfiles.ts).

## Purpose

The bounded Admin-only profile client. `profileFilter` rejects controls and line separators before trimming, maps empty ordinary spaces to an unfiltered search, detects an eleven-digit mobile or email, and bounds a username at 50 characters. Filters stay in memory and JSON POST bodies; `searchProfiles` always sends a page and size 20 to `/api/admin/users/profile-search`. `loadProfile` accepts only UUIDs and loads `/api/admin/users/{id}/profile`.

`projectProfileSummary`, `projectProfilePage`, `projectProfileDetail` and `projectProfileAddress` retain only the documented fields and reject malformed data. Summaries omit contacts and birth dates. Detail adds mobile, optional email and birth date, the profile version and addresses; it permits legacy profile column widths, nullable optional fields and calendar dates, and zero to three uniquely identified addresses with at most one default. Address text follows the saved-address bounds without requiring exactly one default. Address versions are omitted. The API remains the authorization boundary; readers preserve bounded `ApiError` codes and reject invalid successful responses.

`tests/adminProfiles.test.ts` exercises classification, projections, request bodies, malformed UUIDs and bounded failures.
