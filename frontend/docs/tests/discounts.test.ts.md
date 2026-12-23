# tests/discounts.test.ts

Verifies strict discount and count projection, malformed dates/value/target fields, Dhaka midnight boundary, exact list/create/update/end requests, bounded errors, valid Bengali 50-item pages and oversized response rejection.

Review regressions authored 2026-10-14 reject single-element enum arrays: the shared value parser rejects targetType and kind arrays, and a status array is rejected by the direct and page projections and reported as INVALID_RESPONSE on list/create/update/end replies.
