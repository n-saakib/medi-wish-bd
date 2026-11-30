# `UserProfileTest.java`

Source: [`src/test/java/bd/mediwish/user/UserProfileTest.java`](../../../../../../../src/test/java/bd/mediwish/user/UserProfileTest.java)

## Purpose

Direct unit test of the profile record returned after sign-in, refresh and from `/api/user/me`.

## Verification

`UserProfile.from(user)` maps username, mobile, email and the role, and the record has exactly those four components, so the password verifier cannot leak through it. Each of the four roles is reported as assigned, and zero or two roles throw `IllegalStateException` (without the username in the message) instead of guessing.
