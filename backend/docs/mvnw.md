# `mvnw`

Source: [`../mvnw`](../mvnw)

## Purpose and behavior

The checked-in Maven Wrapper shell script runs the project's pinned Maven distribution on Linux and other POSIX shells. It reads `.mvn/wrapper/maven-wrapper.properties`; the [properties mirror](.mvn/wrapper/maven-wrapper.properties.md) documents the download URL and SHA-256 verification.

Ticket55 changes only the Git executable mode to `100755`, allowing CI to invoke `./mvnw` directly with its existing `/bin/sh` shebang and LF content. Windows uses the unchanged `mvnw.cmd`. The migration job invokes the older base wrapper through `sh ./mvnw` because the accepted base revision stores it without executable permission.

## Verification boundary

The CI policy requires a SHA-256 checksum in the wrapper properties, and Linux CI runs `./mvnw`. Native Windows backend commands use `mvnw.cmd`. The hosted run at `c7d1ad53` ran the backend suites on Linux through `./mvnw`. No wrapper source logic was changed.
