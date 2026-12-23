# `ProductImageRequestsTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ProductImageRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ProductImageRequestsTest.java)

The strict image request shapes, without storage. A full upload keeps Bengali and accented alt text and reads `replaces`. Each refused upload changes one thing in a valid request and checks the refused field: a command field only in the query, a repeated or unknown field, a wrong file part, a bad id and a file without a name. Alt text updates need an explicit nullable text and a version; an order needs the same unique ids in both lists, at most eight, as arrays.
