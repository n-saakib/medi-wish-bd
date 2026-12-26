# `backend/pom.xml`

Source: [`pom.xml`](../pom.xml)

## Purpose

This Maven build describes the backend application, its runtime dependencies, the Java release, the executable jar and the optional compatibility check. Versions managed by the Spring Boot parent stay centralized. Every version the parent does not manage is a property (`awssdk.version`, `bouncycastle.version`, `fastcsv.version`, `fastexcel.version`, `jjwt.version`, `jobrunr.version`, `springdoc.version`), so each library has one update point.

## Project metadata

- Coordinates are `bd.mediwish:medi-wish:0.1.0-SNAPSHOT`.
- The artifact is explicitly packaged as a jar and its final file name is `medi-wish`.
- Java release is 25, matching the repository's required JDK.
- The description identifies the artifact as the Medi Wish online medical-store backend.

## Runtime dependencies

| Dependency | Purpose |
| --- | --- |
| `spring-boot-starter-webmvc` | Spring MVC and the embedded HTTP server. |
| `spring-boot-starter-security` | Deny-by-default HTTP security and future authentication extension. |
| `bcprov-jdk18on` `1.87` | Bouncy Castle provider required by Spring Security's Argon2 password encoder. |
| `spring-boot-starter-actuator` | Restricted liveness/readiness endpoints. |
| `spring-boot-starter-data-jpa` | JPA and Hibernate persistence support. |
| `spring-boot-starter-liquibase` | Runs versioned database migrations at startup. |
| `postgresql` (runtime) | PostgreSQL JDBC driver for the configured database. |
| `jjwt-api` `${jjwt.version}` (`0.13.0`) | Compile-time JJWT API used by the fixed HS256 access-token codec. |
| `jjwt-impl` `${jjwt.version}` (runtime) | Runtime JJWT implementation; kept out of compile scope. |
| `jjwt-jackson` `${jjwt.version}` (runtime) | Runtime Jackson serializer/parser adapter for JJWT. |
| `fastcsv` `${fastcsv.version}` (`4.4.1`) | Streaming CSV reader for catalog import files (Ticket 21; strict field counts, unclosed quotes refused and a bounded field buffer) and the CSV export writer (Ticket 22); no transitive dependencies. |
| `fastexcel` `${fastexcel.version}` (`0.20.4`) | Ticket 22 streaming XLSX export writer; brings `opczip`. |
| `fastexcel-reader` `${fastexcel.version}` (`0.20.4`) | StAX XLSX reader for catalog import files (Ticket 21); reports formula and error cells without evaluating them. Its `commons-io` is excluded so the newer version Liquibase needs is not downgraded; the dependency tree otherwise matches `dev`. |
| `s3` `${awssdk.version}` (`2.61.7`) | AWS SDK S3 client for Product images with provider `s3` (Ticket 79). `netty-nio-client` and `apache5-client` are excluded. No BOM: the `s3` POM pins every SDK module to its own version and Spring Boot manages none of them; it also brings `reactive-streams`. |
| `url-connection-client` `${awssdk.version}` | The SDK HTTP client built on the JDK, so no Netty or Apache HTTP client is added. |
| `spring-boot-starter-webmvc-test` (test) | MVC-focused test support; it brings the common Spring Boot test foundation transitively. |

Keeping the application on Boot-managed versions avoids independent framework drift: a library the parent manages stays on the parent's version, even when a newer one exists, unless a public advisory affects it (Ticket 76 default). The focused WebMVC test starter is sufficient for the current tests; a second generic test starter would duplicate its transitive dependencies. `fastexcel-reader` `${fastexcel.version}` (test) reads exported workbooks back in tests; it brings `aalto-xml` and `commons-compress` (with `commons-io` and `commons-codec`) to the test classpath only. Apache POI was rejected for its larger dependency set.

## Build plugins and lifecycle

- `spring-boot-maven-plugin` creates and runs the executable Spring Boot jar.
- `maven-failsafe-plugin` binds `integration-test` and `verify`, so `*IT` classes run as integration tests during `verify`.
- The compiler plugin and its version are inherited from the Spring Boot parent. The effective build uses a recent compiler plugin with `release 25`; no child override is needed.

## Compatibility profile

The default runtime also includes Bouncy Castle `bcprov-jdk18on` `1.87`, required by Spring Security's Argon2 password encoder. The `compatibility` profile adds JobRunr Spring Boot 4 starter `9.1.1` and springdoc WebMVC API `3.3.1`. They are profile-only because the initial runtime does not need background workers, a dashboard or a public API-description endpoint. [`DependencyCompatibilityIT`](src/test/java/bd/mediwish/compatibility/DependencyCompatibilityIT.java.md) starts these integrations against an isolated PostgreSQL schema and verifies their restricted behavior. Normal builds therefore use the default dependency set, while `-Pcompatibility` checks the optional boundary explicitly; CI runs [two classes](ci.md#compatibility-step) under it.

On every AWS SDK update, repeat the dependency tree check: only SDK artifacts and their libraries are new, no Netty or Apache HTTP client appears, no existing version changes, and Mockito stays out of compile and runtime scope. A new SDK version can add another default HTTP client.
