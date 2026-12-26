# StorageProperties.java

Binds the app.storage provider, local-root and namespace settings and, since Ticket 79, `s3.bucket` and `s3.region` (used only with provider `s3`; an absent `s3` block binds as an empty one). There is no access key or endpoint setting. StorageConfiguration owns validation and the local-only profile guard.
