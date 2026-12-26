package bd.mediwish.storage;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import java.nio.file.Path;
import bd.mediwish.environment.DeploymentEnvironment;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static org.assertj.core.api.Assertions.*;
import static org.junit.jupiter.params.provider.Arguments.arguments;
import static org.mockito.Mockito.mockConstruction;
import static org.mockito.Mockito.verify;
class StorageConfigurationTest {
    private static final StorageProperties.S3 S3 = new StorageProperties.S3("t79-unit-bucket", "ap-south-1");
    private final String root=Path.of("target").toAbsolutePath().toString();
    /** Ticket 54 E4: the test- prefix follows the deployment identity, whatever local or test profile is active. */
    @Test void theNamespacePrefixFollowsTheIdentityNotTheProfile() {
        // Pinned once here; every other test asserts by constant. No comma, so ConfigurationIT's @CsvSource stays valid.
        assertThat(StorageConfiguration.TEST_NAMESPACE_RULE).isEqualTo("testing storage namespace must start with test-");
        assertThat(StorageConfiguration.NON_TEST_NAMESPACE_RULE)
            .isEqualTo("production storage namespace must not start with test-");
        for (String profile : new String[] {"local", "test"}) {
            assertThatCode(() -> StorageConfiguration.validate(new StorageProperties("local",root,"test-unit",null),TESTING,profile))
                .doesNotThrowAnyException();
            assertThatCode(() -> StorageConfiguration.validate(new StorageProperties("local",root,"prod-check",null),PRODUCTION,profile))
                .doesNotThrowAnyException();
            assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"prod-check",null),TESTING,profile))
                .hasMessage(StorageConfiguration.TEST_NAMESPACE_RULE);
            assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"test-unit",null),PRODUCTION,profile))
                .hasMessage(StorageConfiguration.NON_TEST_NAMESPACE_RULE);
        }
    }

    static Stream<Arguments> configurations() {
        String root = Path.of("target").toAbsolutePath().toString();
        return Stream.of(
            arguments("local", root, "test-unit", TESTING, "test", null),
            arguments("local", root, "prod-check", PRODUCTION, "", StorageConfiguration.LOCAL_PROFILE_RULE),
            arguments("S3", root, "prod-check", PRODUCTION, "local", StorageConfiguration.PROVIDER_RULE),
            arguments("azure", root, "prod-check", PRODUCTION, "local", StorageConfiguration.PROVIDER_RULE),
            arguments("", root, "prod-check", PRODUCTION, "local", StorageConfiguration.PROVIDER_RULE),
            arguments(null, root, "prod-check", PRODUCTION, "local", StorageConfiguration.PROVIDER_RULE),
            arguments("local", "relative", "prod-check", PRODUCTION, "local", StorageConfiguration.ROOT_RULE),
            arguments("local", root, "../escape", PRODUCTION, "local", StorageConfiguration.NAMESPACE_RULE),
            // Order: provider, root and syntax before the prefix rule, the prefix rule before the profile rule.
            arguments("azure", root, "prod-check", TESTING, "test", StorageConfiguration.PROVIDER_RULE),
            arguments("local", "relative", "prod-check", TESTING, "test", StorageConfiguration.ROOT_RULE),
            arguments("local", root, "Bad_Name", TESTING, "test", StorageConfiguration.NAMESPACE_RULE),
            arguments("local", root, "prod-check", TESTING, "", StorageConfiguration.TEST_NAMESPACE_RULE),
            arguments("local", root, "test-unit", TESTING, "", StorageConfiguration.LOCAL_PROFILE_RULE),
            // s3 needs no profile and no local root; the namespace rules stay.
            arguments("s3", root, "prod-check", PRODUCTION, "", null),
            arguments("s3", "relative", "test-unit", TESTING, "", null),
            arguments("s3", root, "Bad_Name", TESTING, "", StorageConfiguration.NAMESPACE_RULE),
            arguments("s3", root, "prod-check", TESTING, "", StorageConfiguration.TEST_NAMESPACE_RULE),
            arguments("s3", root, "test-unit", PRODUCTION, "", StorageConfiguration.NON_TEST_NAMESPACE_RULE));
    }

    @ParameterizedTest(name = "{0} {2} as {3}, profile ''{4}'': {5}")
    @MethodSource("configurations")
    void theFirstBrokenStorageRuleIsReportedWithoutProvisioning(String provider, String storageRoot, String namespace,
            DeploymentEnvironment identity, String profile, String rule) {
        var properties = new StorageProperties(provider, storageRoot, namespace, S3);
        String[] profiles = profile.isEmpty() ? new String[0] : new String[] {profile};
        if (rule == null) assertThatCode(() -> StorageConfiguration.validate(properties, identity, profiles)).doesNotThrowAnyException();
        else assertThatThrownBy(() -> StorageConfiguration.validate(properties, identity, profiles)).hasMessage(rule);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"ab", "a234567890123456789012345678901234567890123456789012345678901234", "Upper-case",
            "dot.name", "under_score", "-leading", "trailing-"})
    void anInvalidBucketNameIsRefused(String bucket) {
        assertThatThrownBy(() -> validateS3(bucket, "ap-south-1")).hasMessage(StorageConfiguration.BUCKET_RULE);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"ap-south", "apsouth-1", "AP-SOUTH-1", "ap_south_1", "ap-south-12", "a-south-1"})
    void anInvalidRegionIsRefused(String region) {
        assertThatThrownBy(() -> validateS3("t79-unit-bucket", region)).hasMessage(StorageConfiguration.REGION_RULE);
    }

    @ParameterizedTest
    @CsvSource({"abc, ap-south-1", "a23456789012345678901234567890123456789012345678901234567890123, us-gov-west-1"})
    void theShortestAndLongestBucketNamesAreAccepted(String bucket, String region) {
        assertThatCode(() -> validateS3(bucket, region)).doesNotThrowAnyException();
    }

    /** Provider, bucket, region, then the namespace; local ignores the bucket and region. */
    @Test void theS3RulesComeInOrderAndOnlyForS3() {
        // Pinned once here, without a comma.
        assertThat(StorageConfiguration.PROVIDER_RULE).isEqualTo("app.storage.provider must be local or s3");
        assertThat(StorageConfiguration.BUCKET_RULE).isEqualTo("app.storage.s3.bucket must be a valid bucket name");
        assertThat(StorageConfiguration.REGION_RULE).isEqualTo("app.storage.s3.region must be a valid region");
        var broken = new StorageProperties.S3("", "");
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("azure", root, "Bad_Name", broken), TESTING))
            .hasMessage(StorageConfiguration.PROVIDER_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("s3", root, "Bad_Name", broken), TESTING))
            .hasMessage(StorageConfiguration.BUCKET_RULE);
        assertThatThrownBy(() -> validateS3("t79-unit-bucket", "", "Bad_Name")).hasMessage(StorageConfiguration.REGION_RULE);
        assertThatCode(() -> StorageConfiguration.validate(new StorageProperties("local", root, "test-unit", broken), TESTING, "test"))
            .doesNotThrowAnyException();
    }

    /** Spring infers {@code close()} from the class of the bean, not from the factory method's return type. */
    @Test void theS3ClientIsClosedWithTheContext() {
        try (var adapters = mockConstruction(S3ObjectStorage.class)) {
            new WebApplicationContextRunner().withUserConfiguration(StorageConfiguration.class)
                .withBean(DeploymentEnvironment.class, () -> TESTING)
                .withPropertyValues("app.storage.provider=s3", "app.storage.namespace=test-unit",
                    "app.storage.s3.bucket=t79-unit-bucket", "app.storage.s3.region=ap-south-1")
                .run(context -> assertThat(context).hasNotFailed());
            verify(adapters.constructed().getFirst()).close();
        }
    }

    private void validateS3(String bucket, String region, String... namespace) {
        StorageConfiguration.validate(new StorageProperties("s3", root, namespace.length == 0 ? "test-unit" : namespace[0],
            new StorageProperties.S3(bucket, region)), TESTING);
    }
}
