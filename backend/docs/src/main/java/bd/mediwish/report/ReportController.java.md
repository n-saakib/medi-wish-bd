# `ReportController.java`

`GET /api/staff/reports/summary` (Admin and Moderator, authorized in `SecurityConfiguration`; web applications only). It takes the whole query as a `MultiValueMap`, so an unknown or repeated parameter is refused rather than ignored, then calls `ReportService.period` and `ReportService.summary`. The parameters are parsed only after authorization. It writes nothing and logs nothing.
