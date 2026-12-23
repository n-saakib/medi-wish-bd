# `CurrentUserAuthenticationTest.java`

Source: [`src/test/java/bd/mediwish/auth/CurrentUserAuthenticationTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/CurrentUserAuthenticationTest.java)

## Purpose

Unit coverage for loading the current User from an access token, with mocked codec, session service and User repository. For every role, an active session resolves the persisted profile, current role and exactly its own `ROLE_` authority (the hierarchy widens it at route authorization), not role claims from the token. An invalid token is rejected before the session is read, and a revoked or expired session without granting current role authorities. A User whose stored verifier is blank or unusable is unauthenticated (`401`) without granting authorities.

## Verification

Deterministic promotion versus bearer authentication is covered through real HTTP and PostgreSQL by [`ConcurrentRoleChangeIT`](ConcurrentRoleChangeIT.java.md). Role denial over HTTP is covered by [`RoleAuthorizationIT`](RoleAuthorizationIT.java.md).
