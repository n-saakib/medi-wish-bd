# StorageConfiguration.java

Servlet-only storage configuration. Ticket 79: `app.storage.provider` chooses the one adapter for upload, display and removal: exactly `s3` builds [`S3ObjectStorage`](S3ObjectStorage.java.md), everything else builds [`LocalObjectStorage`](LocalObjectStorage.java.md), so with `local` no S3 client exists. There is no fallback and no copy between them. The guard is a `SmartInitializingSingleton`, so it runs after the database claim and migration; no rule text holds a configured value.

| Provider | Rules, in order |
| --- | --- |
| `local` | `PROVIDER_RULE` ("app.storage.provider must be local or s3"), `ROOT_RULE`, `NAMESPACE_RULE`, the namespace prefix, `LOCAL_PROFILE_RULE`. Bucket and region are ignored. |
| `s3` | `PROVIDER_RULE`, `BUCKET_RULE`, `REGION_RULE`, `NAMESPACE_RULE`, the namespace prefix. No profile rule; `local-root` is ignored. |

A bucket name is 3 to 63 lowercase letters, digits and hyphens, starting and ending with a letter or digit. Dots are legal in S3 and refused here, because they break HTTPS with bucket host names. A region looks like `ap-south-1`. The bean exists before the guard runs and the SDK refuses a blank region, so an invalid one is replaced by the placeholder `unset-1` and the start then fails on `REGION_RULE`.

Ticket 54: the namespace prefix follows the [`DeploymentEnvironment`](../environment/DeploymentEnvironment.java.md), not the Spring profile: `testing` requires a `test-` namespace (`TEST_NAMESPACE_RULE`, "testing storage namespace must start with test-") and `production` refuses one (`NON_TEST_NAMESPACE_RULE`, "production storage namespace must not start with test-"), so the two environments never share a namespace directory or key prefix. Hosted or no-profile local storage is refused, so a hosted start cannot silently use the disk.
