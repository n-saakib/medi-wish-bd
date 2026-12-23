# Maven wrapper distribution

The script-only wrapper 3.3.4 downloads Maven 3.9.16 from Maven Central. `distributionSha256Sum` rejects a new download with different bytes. It protects the Maven distribution, not application dependencies. Both Windows `mvnw.cmd` and Linux `mvnw` enforce it. To try the checksum by hand, use an empty wrapper cache, because an existing extracted distribution can be reused.

The Linux wrapper's executable bit lives in the Git index. The migration base uses `sh ./mvnw` because older commits can retain mode 100644.
