# StorageConfigurationTest.java

Exercises valid test configuration plus provider/root/profile/namespace isolation failures without provisioning an object namespace.

## Ticket 54 identity-keyed namespace rule (U-54-02)

The prefix rule is keyed on the deployment identity, not the profile: `StorageConfiguration.validate(properties, identity, profiles...)`. `theNamespacePrefixFollowsTheIdentityNotTheProfile` runs all four identity × prefix pairs under both the `local` and `test` profiles: `testing` requires `test-` (`TEST_NAMESPACE_RULE`), `production` refuses it (`NON_TEST_NAMESPACE_RULE`). It pins both texts literally once (`testing storage namespace must start with test-`, `production storage namespace must not start with test-`; no comma, so `ConfigurationIT`'s `@CsvSource` stays valid); other tests assert by constant. `theFirstBrokenStorageRuleIsReportedWithoutProvisioning` is one table of configurations (blank and unknown providers among them) and the first rule each breaks, in the order provider, root, namespace syntax, prefix, `LOCAL_PROFILE_RULE`; `s3` rows are accepted without a profile or an absolute root, with both namespace prefix rules.

## Ticket 79 S3 settings

Invalid bucket names and regions (null, empty and each forbidden form) are refused with `BUCKET_RULE` and `REGION_RULE`; the shortest and longest bucket names pass. `theS3RulesComeInOrderAndOnlyForS3` pins the provider, bucket and region texts (no comma), the order provider, bucket, region, namespace, and that `local` ignores bucket and region.

`theS3ClientIsClosedWithTheContext` starts the configuration with provider `s3` and a mocked `S3ObjectStorage`, and verifies that closing the context calls its `close()`, which Spring infers from the class of the bean.
