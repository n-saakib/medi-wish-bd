# `StaffCustomerMessagesControllerTest.java`

Source: [`src/test/java/bd/mediwish/notification/StaffCustomerMessagesControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/StaffCustomerMessagesControllerTest.java)

Ticket 52 U1 for [`StaffCustomerMessagesController`](../../../../../main/java/bd/mediwish/notification/StaffCustomerMessagesController.java.md) over a mocked service: the exact serialized body (keys, enum names, `null`s, instants) with `no-store`, the same body with a query string, no raw code in it; the follow-up passes the parsed pairs and the principal (Admin) and answers the same shape; malformed and upper-case ids are `404` on both routes, an unknown event `400 INVALID_REQUEST` without echo and `text/plain` `415`, all without a service call. Admin and Moderator bodies are identical because the controller has no role branch. 3 tests.
