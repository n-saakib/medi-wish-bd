# StorageConfigurationTest.java

Exercises valid test configuration plus provider/root/profile/namespace isolation failures without provisioning an object namespace.

## Ticket 54 identity-keyed namespace rule (U-54-02)

The prefix rule is keyed on the deployment identity, not the profile: `StorageConfiguration.validate(properties, identity, profiles...)`. `theNamespacePrefixFollowsTheIdentityNotTheProfile` runs all four identity × prefix pairs under both the `local` and `test` profiles: `testing` requires `test-` (`TEST_NAMESPACE_RULE`), `production` refuses it (`NON_TEST_NAMESPACE_RULE`). It pins both texts literally once (`testing storage namespace must start with test-`, `production storage namespace must not start with test-`; no comma, so `ConfigurationIT`'s `@CsvSource` stays valid); other tests assert by constant. `theFirstBrokenStorageRuleIsReportedWithoutProvisioning` is one table of configurations (a blank provider among them) and the first rule each breaks, in the order provider, root, namespace syntax, prefix, `LOCAL_PROFILE_RULE`.
