# `ManualReviewTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ManualReviewTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ManualReviewTestApiTest.java)

Ticket 37 unit test of the pure parts of `ManualReviewTestApi`: the approve and reject bodies carry exactly the contract keys (a null reason is sent as JSON `null`), the money-table rule matches refund, collection and payment tables only, and `latestReview` is the last `reviews` entry.
