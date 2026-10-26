# AdminProfileReadRepository.java

Three scalar queries for Admin reads: searchIds applies the explicit state allow-list, literal username prefix or exact mobile/case-insensitive email, orders by C-collated username and supplies a matching count; summaries projects only allowed list fields for a page of IDs; profile projects allowed fields plus optional pending mobile.

A dedicated read repository preserves shared UserRepository and Ticket 08 contracts. Both constructor projections join the one current role, never load a credential-bearing User entity. The service restores ID order after summaries and drops IDs missing between statements. AdminProfileReadIT proves the JPQL/UUID mappings and all three state predicates against PostgreSQL.
