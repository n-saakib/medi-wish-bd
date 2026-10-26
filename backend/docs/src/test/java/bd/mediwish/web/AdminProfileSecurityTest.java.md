# `AdminProfileSecurityTest.java`

Executes the production `SecurityConfiguration` filter chain over a probe controller, isolating authorization from application parsing and persistence. Both new profile routes and the existing role detail require a current Admin with verified MFA. Customers, DeliveryPeople and verified Moderators receive ACCESS_DENIED; restricted Admin/Moderator enrollment, challenge and replacement sessions receive MFA_REQUIRED; anonymous callers receive AUTHENTICATION_REQUIRED.

The oversized-search matrix proves that 17 KiB requests are authorized before the body limiter: denied actors keep the ordinary denial, while an authorized Admin gets INVALID_REQUEST. Every response is no-store and correlated. U1-12 changes the same token's resolved role from Admin to Moderator between requests, proving current-role enforcement. Real mappings and transactional audit behavior are separate PostgreSQL integration tests.

Verification is recorded in Ticket 13 T4 evidence after execution; authoring alone makes no passing claim.
