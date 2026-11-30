# UserRole

The exactly-one-role vocabulary is CUSTOMER (rank 0), DELIVERY_PERSON (1), MODERATOR (2), ADMIN (3). `includes(requiredRole)` compares explicit ranks so a role has all lower-role permissions. Spring Security expands the role hierarchy while the access policy emits only the current role's authority. `UserRoleTest` covers ordering, self inclusion and upward refusal.
