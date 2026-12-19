# `StaffMostSoldController.java`

`GET /api/staff/most-sold` (Admin and Moderator, authorized in `SecurityConfiguration`; web applications only). The route takes no parameters: any non-null `getQueryString()` (a key, a repeated key, an empty query and a bare trailing `?`) is `400 INVALID_REQUEST`, after authorization and before the read, and the query is never echoed. Otherwise it returns `StaffMostSoldService.read()`. It writes nothing and logs nothing.
