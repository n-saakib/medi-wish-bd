# AdminProfileService.java

Audited business reads with public search(actorId, filter, page, size) and detail(actorId, userId). Both are read-write Transactional methods: metadata must commit with the successful read, and an audit failure propagates rather than returning unrecorded private data. HTTP authorization belongs to the secured route boundary; direct service calls do not grant or check roles.

Detail reads one scalar row or throws UserNotFoundException, reads addresses in created_at/id order, projects permitted fields, and saves one view event. Search binds one normalized filter, uses a small first-page count query on offset overflow, skips summaries for empty IDs, otherwise restores ID order while dropping disappeared rows, then records the actual returned item count. It uses Clock and MDC requestId, adds no logs, providers or retries. READ COMMITTED permits address/summary statements to observe later commits; the scalar profile fields/version remain consistent.
