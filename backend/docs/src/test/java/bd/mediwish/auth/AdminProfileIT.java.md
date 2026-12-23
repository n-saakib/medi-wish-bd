# `AdminProfileIT.java`

Source: [`src/test/java/bd/mediwish/auth/AdminProfileIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileIT.java)

## Purpose

Ticket 13 Admin profile search and detail through the production security chain and real PostgreSQL (`integration`, `security`, `regression`). One application with a `StatementInspector` (`SqlCapture`); the Super Admin is provisioned once.

- **Mappings and filters** The role detail and the profile detail stay distinct; username, trimmed mobile and case-insensitive email each find only their target with the exact summary keys; unknown values find nothing.
- **Pages** Byte order, literal wildcards, quote (username and email), Bengali and backslash probes with no hit, a control character `400`, and an overflow page that keeps the real total and audits zero results.
- **Detail** Exact keys for a DeliveryPerson (read and searched by an Admin whose closure is requested), the Super Admin's own profile and a Customer with Bengali values, with zero, one and three addresses in order.
- **Refusals** A malformed body, an unknown key and a malformed id are `400`, an unknown User `404`, and a Moderator gets the same `403` body for a real and a guessed id, and `403` for their own; none writes an access row.
- **Access audit** Each successful read writes exactly one metadata-only row (nine columns); a repeated search returns the same data and writes its own row; a failed audit commit returns no profile; deleting the User keeps the rows unlinked.
- **Account states** (Ticket 47) Every state of the database constraint is classified as visible or hidden, each repository query and both routes follow the list, so a new state needs a decision here.
- **Reads and costs** Search and detail read only the accepted profile tables and write only the access row; full pages of 1, 20 and 50 Users use the same statements (at most 12), and a book of three addresses as many as an empty one.

Route-level denial and body limits are also covered by `catalog/RouteAccessIT`; filter rules by the unit tests. Captured logs omit tracked values. The static key arrays `SUMMARY`, `DETAIL` and `ADDRESS` are used by other auth ITs.
