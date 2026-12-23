# `UserRepository.java`

Source: [`src/main/java/bd/mediwish/user/UserRepository.java`](../../../../../../../src/main/java/bd/mediwish/user/UserRepository.java)

Spring Data repository for shared User persistence. Controllers and web adapters do not call these queries directly.

| Member | Behavior |
| --- | --- |
| `existsByUsername`, `existsByMobile` | Registration uniqueness checks used by `UserService` before hashing. |
| `existsByMobileAndIdNot`, `existsByEmailIgnoreCaseAndIdNot` | Reject contact values held by another User during profile changes. Database unique constraints remain the race backstop. |
| `findByUsername`, `findByMobile`, `findByEmailIgnoreCase` | Exact username, exact mobile and case-insensitive email lookups for `AuthenticationService`. Email is unique ignoring case (changeset `009-unique-user-email`), so the email lookup returns at most one User; the service never calls it with `null`, which Spring Data would turn into `email IS NULL`. |
| `findProfileById(id)` | Projects `ProfileView` in one read without loading eager roles. |
| `existsByRole(role)` | Whether any User holds the role; `FirstAdminProvisioningService` refuses when an `ADMIN` exists. |
| `findByUsernameForUpdate(username)` | `PESSIMISTIC_WRITE` lock by exact normalized username; account-recovery completion takes it before the code lock. |
| `findByIdForUpdate(id)` | `PESSIMISTIC_WRITE` row lock; profile edits and first-Admin provisioning use it. |
| `findByIdForShare(id)` | `PESSIMISTIC_READ` (FOR SHARE) lock taken before password session creation and bearer authentication. |
| `findAllByIdForUpdate(ids)` | Locks actor and target in UUID order before a role assignment or an account-recovery command. |
| `search(prefix, role, pageable)` | Bounded Admin User search with a matching count. The caller supplies a LIKE-escaped prefix with its trailing wildcard, or `null`; role is an exact enum name or `null`. SQL orders usernames with C collation and uses an explicit backslash escape. Ticket 47: both the page and the count exclude `CLOSED` accounts. |
| `findClosingIdsAfter(after, limit)` | Ticket 47 sweep candidates: native keyset page of `CLOSURE_REQUESTED` ids greater than `after`, in id order, at most `limit` (the partial index `ix_users_closing` keeps it to the few closing rows). |
| `findUsernamesById(ids)` | Batched username-only projection for staff Discount editor and history names, avoiding full personal profiles. |

The locking JPQL queries lock the User row inline before eager role hydration; `ConcurrentRoleChangeIT` forces the waits these locks cause. FOR SHARE conflicts with role replacement's FOR NO KEY UPDATE but lets concurrent sign-ins coexist. Queries bind all values; no username is placed in a URL or log. Covered by `UserServiceTest`, `AuthenticationServiceTest`, `FirstAdminProvisioningTest` and, against PostgreSQL, `FirstAdminProvisioningIT` and `ConcurrentRoleChangeIT`.
