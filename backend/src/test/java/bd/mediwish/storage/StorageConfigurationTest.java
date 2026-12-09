package bd.mediwish.storage;
import org.junit.jupiter.api.Test;
import java.nio.file.Path;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static org.assertj.core.api.Assertions.*;
class StorageConfigurationTest {
    private final String root=Path.of("target").toAbsolutePath().toString();
    @Test void namespaceAndProfilesAreValidatedWithoutProvisioningStorage() {
        StorageConfiguration.validate(new StorageProperties("local",root,"test-unit"),TESTING,"test");
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"prod-check"),PRODUCTION))
            .hasMessage(StorageConfiguration.LOCAL_PROFILE_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("s3",root,"prod-check"),PRODUCTION,"local"))
            .hasMessage(StorageConfiguration.PROVIDER_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local","relative","prod-check"),PRODUCTION,"local"))
            .hasMessage(StorageConfiguration.ROOT_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"../escape"),PRODUCTION,"local"))
            .hasMessage(StorageConfiguration.NAMESPACE_RULE);
    }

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

    /** Order unchanged: provider, root and syntax before the prefix rule, the prefix rule before the profile rule. */
    @Test void ruleOrderIsKept() {
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("s3",root,"prod-check"),TESTING,"test"))
            .hasMessage(StorageConfiguration.PROVIDER_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local","relative","prod-check"),TESTING,"test"))
            .hasMessage(StorageConfiguration.ROOT_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"Bad_Name"),TESTING,"test"))
            .hasMessage(StorageConfiguration.NAMESPACE_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"prod-check"),TESTING))
            .hasMessage(StorageConfiguration.TEST_NAMESPACE_RULE);
        assertThatThrownBy(() -> StorageConfiguration.validate(new StorageProperties("local",root,"test-unit"),TESTING))
            .hasMessage(StorageConfiguration.LOCAL_PROFILE_RULE);
    }
}
