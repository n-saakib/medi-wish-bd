# `CatalogExportController.java`

Package-private staff HTTP adapter for `GET /api/staff/products/export`. The existing security matcher `GET /api/staff/products/*` already restricts it to Admin and Moderator; the controller repeats `CatalogAuthorization.require(current, CatalogArea.CATALOG)` as the second layer, so a current Customer or DeliveryPerson gets `403 ACCESS_DENIED` before validation.

Parameters: required `format` (`csv` or `xlsx`), and the list filters `q` (up to 100 characters), `categoryId` (UUID), `status` (`ACTIVE`, `INACTIVE`, `NEEDS_PRICE`) and `reviewRequired` (`true`/`false`), validated by `CatalogExportFormat` and `CatalogRequests`; `page` and `size` are ignored. Invalid input is `400 INVALID_REQUEST` and the service is not called.

On success the response is `200` with the format content type, exact `Content-Length`, `Content-Disposition: attachment; filename="medi-wish-catalog-YYYYMMDD.<ext>"` and `X-Content-Type-Options: nosniff`; `RequestCorrelationFilter` supplies `Cache-Control: no-store` and `X-Request-ID`. The file is copied to the response and deleted in `finally`. A database failure from the service is the bounded `500 INTERNAL_ERROR` envelope with no download headers. Admin and Moderator receive the same columns; export grants no pricing change. No logging.
