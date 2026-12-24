# address/AddressBookServiceTest.java

Covers lock/read/check/write order, native insertion, replay and cap precedence, stale versus identical edits, one bump per default move, free removal/promotion, limit refusal without mutation, closing and missing owners refused for create, edit and delete before any address read, unowned ids and stale deletes, and a lock-free read of a closing book.
