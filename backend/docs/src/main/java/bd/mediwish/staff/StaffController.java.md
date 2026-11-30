# `StaffController.java`

Source: [StaffController.java](../../../../../../../src/main/java/bd/mediwish/staff/StaffController.java)

GET /api/staff/me preserves Ticket 06's shape: authenticated username, a singleton roles array and the Super Admin flag from the bootstrap ID plus current ADMIN role. Only MODERATOR or ADMIN reaches it (ADMIN inherits MODERATOR); lower roles receive ACCESS_DENIED and missing authentication 401.

The bootstrap lookup is one additional statement. Provisioning and role integration tests verify the response and immediate permission transitions.
