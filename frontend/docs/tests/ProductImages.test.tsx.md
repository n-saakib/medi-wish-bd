# tests/ProductImages.test.tsx

Mounted image-card behavior tests exercise idle/loading/load-error/limit states, browser prechecks, preserved upload identity on transport/503 replay, fresh identity for new choices and discarded nonretryable refusals. Tests cover synchronous busy guards, dialog closure before replacement/remove/order transport, retained typed description on a transport, `400` or `503` refusal, alt/version saves that trim plain spaces only, authoritative stale/limit reloads, confirmation/cancel/removal focus (removing the middle of three images focuses the one that takes its place), late upload callback rejection after leaving the page and a late image list of another Product (a wrapper changes the Product of one mounted card). A failed upload's **Try again** goes when the next file fails the precheck.

A dialog the browser closes by itself during a description save opens again and shows the focused failure; when idle it closes, returns focus to the thumbnail and can be reopened. A close event that arrives while a removal is pending leaves the dialog closed.

Repeated identical file refusals (then an oversized file) return focus to the existing status immediately, including when React skips a render because the error copy is unchanged. A mounted regression chooses two invalid files and one oversized file and requires focus after each refusal with no upload request.

The accepted main-image hint stays below the grid in the empty state as well as with images, matching plan T3 item5 and the browser state check.

The save regression types an NBSP/BOM description inside plain spaces and requires those boundary characters in the request, the thumbnail name and the image alt.

A committed-upload regression makes the initial list succeed, the POST return 201, and the following list fail. It requires the load-failure alert, no upload-retry status, one POST throughout, and a successful list-only retry restoring the thumbnail and enabled controls.

The committed-upload regression also starts with focus on the upload control and requires the recovery alert to receive activeElement after the grid disappears. Committed removal at the eight-image limit hides stale thumbnails and offers GET-only retry restoring seven images and the upload slot. A stale alt save whose recovery read fails requires the focused alert with no refreshed-list success claim, and recovers with one mutation throughout.
