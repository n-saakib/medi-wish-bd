package bd.mediwish.storage;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import java.nio.file.Path;
import bd.mediwish.environment.DeploymentEnvironment;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static org.assertj.core.api.Assertions.*;
import static org.junit.jupiter.params.provider.Arguments.arguments;
class StorageConfigurationTest {
    private final String root=Path.of("target").toAbsolutePath().toString();
    /** Ticket 54 E4: the test- prefix follows the deployment identity, whatever local or test profile is active. */
    @Test void theNamespacePrefixFollowsTheIdentityNotTheProfile() {
        // Pinned once here; every other test asserts by constant. No comma, so ConfigurationIT's @CsvSource stays valid.
        assertThat(StorageConfiguration.TEST_NAMESPACE_RULE).isEqualTo("testing storage namespace must start with test-");
        assertThat(StorageConfiguration.NON_TEST_NAMESPACE_RULE)
            .isEqualTo("production storage namespace must not start with test-");
        for (String profile : new String[] {"local", "test"}) {
            assertThatCode(() -> StorageConfiguration.validate(new StorageProperties("local",root,"test-unit"),TESTING,profile))
                .doesNotThrowAnyException();
            assertThatCode(() -> StorageConfiguration.validate(new StorageProperties("local",root,"prod-check"),PRODUCTION,profile))
                .doesNotThrowAnyException();
            assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"prod-check"),TESTING,profile))
                .hasMessage(StorageConfiguration.TEST_NAMESPACE_RULE);
            assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"test-unit"),PRODUCTION,profile))
                .hasMessage(StorageConfiguration.NON_TEST_NAMESPACE_RULE);
        }
    }

    static Stream<Arguments> configurations() {
        String root = Path.of("target").toAbsolutePath().toString();
        return Stream.of(
            arguments("local", root, "test-unit", TESTING, "test", null),
            arguments("local", root, "prod-check", PRODUCTION, "", StorageConfiguration.LOCAL_PROFILE_RULE),
            arguments("s3", root, "prod-check", PRODUCTION, "local", StorageConfiguration.PROVIDER_RULE),
            arguments("", root, "prod-check", PRODUCTION, "local", StorageConfiguration.PROVIDER_RULE),
            arguments("local", "relative", "prod-check", PRODUCTION, "local", StorageConfiguration.ROOT_RULE),
            arguments("local", root, "../escape", PRODUCTION, "local", StorageConfiguration.NAMESPACE_RULE),
            // Order: provider, root and syntax before the prefix rule, the prefix rule before the profile rule.
            arguments("s3", root, "prod-check", TESTING, "test", StorageConfiguration.PROVIDER_RULE),
            arguments("local", "relative", "prod-check", TESTING, "test", StorageConfiguration.ROOT_RULE),
            arguments("local", root, "Bad_Name", TESTING, "test", StorageConfiguration.NAMESPACE_RULE),
            arguments("local", root, "prod-check", TESTING, "", StorageConfiguration.TEST_NAMESPACE_RULE),
            arguments("local", root, "test-unit", TESTING, "", StorageConfiguration.LOCAL_PROFILE_RULE));
    }

    @ParameterizedTest(name = "{0} {2} as {3}, profile ''{4}'': {5}")
    @MethodSource("configurations")
    void theFirstBrokenStorageRuleIsReportedWithoutProvisioning(String provider, String storageRoot, String namespace,
            DeploymentEnvironment identity, String profile, String rule) {
        var properties = new StorageProperties(provider, storageRoot, namespace);
        String[] profiles = profile.isEmpty() ? new String[0] : new String[] {profile};
        if (rule == null) assertThatCode(() -> StorageConfiguration.validate(properties, identity, profiles)).doesNotThrowAnyException();
        else assertThatThrownBy(() -> StorageConfiguration.validate(properties, identity, profiles)).hasMessage(rule);
    }
}
