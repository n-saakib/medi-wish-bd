# ObjectStorage.java

Minimal provider boundary for create-only put, optional get and idempotent delete. Namespace selection belongs to configuration, not callers. Put distinguishes newly created from identical existing objects to support safe rollback compensation. [`LocalObjectStorage`](LocalObjectStorage.java.md) streams a file; [`S3ObjectStorage`](S3ObjectStorage.java.md) (Ticket 79) returns a stream over bytes it has already read.
