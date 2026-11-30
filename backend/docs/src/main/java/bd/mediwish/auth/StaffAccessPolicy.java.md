# `StaffAccessPolicy.java`

Source: [StaffAccessPolicy.java](../../../../../../../src/main/java/bd/mediwish/auth/StaffAccessPolicy.java)

Pure current-single-role decision, applied on every authenticated request. `authorities(role)` emits exactly one `ROLE_<role>` for every role, staff included: Admin, Moderator and DeliveryPerson receive their role authority at password sign-in, exactly like Customers. Spring Security's hierarchy grants lower permissions; this policy never creates extra stored roles.

`isSuperAdmin` requires both the singleton bootstrap identity and the current ADMIN role. Unit tests cover both rules; authentication and role integration tests cover the request boundary.
