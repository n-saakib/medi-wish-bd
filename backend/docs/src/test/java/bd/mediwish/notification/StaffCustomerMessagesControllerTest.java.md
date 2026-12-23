# `StaffCustomerMessagesControllerTest.java`

Source: [`src/test/java/bd/mediwish/notification/StaffCustomerMessagesControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/StaffCustomerMessagesControllerTest.java)

Ticket 52 U1 for [`StaffCustomerMessagesController`](../../../../../main/java/bd/mediwish/notification/StaffCustomerMessagesController.java.md) over a mocked service: the exact serialized body with `no-store`, the same with a query string; the follow-up passes the parsed triples in request order and the principal and answers the same shape; malformed and upper-case ids are `404` on both routes, bad bodies `400 INVALID_REQUEST` without echo and `text/plain` `415`, all without a service call. 3 tests.
