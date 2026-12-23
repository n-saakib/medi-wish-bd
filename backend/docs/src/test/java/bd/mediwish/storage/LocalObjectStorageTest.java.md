# LocalObjectStorageTest.java

Exercises create-only storage, identical replay, conflicting bytes, idempotent deletion and an open NIO reader surviving deletion. Uses a test-owned temporary directory.


Rejects traversal, absolute/backslash/uppercase keys for every operation; checks temporary-file cleanup on replay/conflict and bounded failure when the configured root is a regular file.

A symbolic link anywhere in the object's path is refused by put, get and delete with `StorageUnavailableException` after attribute reads only. The case uses Mockito file-system doubles, because creating a real link needs a privilege the runner may lack. A Windows directory junction is not a symbolic link and is not covered.
