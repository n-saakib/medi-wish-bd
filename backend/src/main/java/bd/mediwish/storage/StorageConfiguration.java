package bd.mediwish.storage;

import bd.mediwish.environment.DeploymentEnvironment;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import java.nio.file.Path;
import java.nio.file.InvalidPathException;
import java.util.Arrays;
import java.util.List;

@Configuration
@EnableConfigurationProperties(StorageProperties.class)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class StorageConfiguration {
    public static final String PROVIDER_RULE = "app.storage.provider must be local or s3";
    public static final String BUCKET_RULE = "app.storage.s3.bucket must be a valid bucket name";
    public static final String REGION_RULE = "app.storage.s3.region must be a valid region";
    public static final String ROOT_RULE = "app.storage.local-root must be an absolute path";
    public static final String NAMESPACE_RULE = "app.storage.namespace must be a valid namespace";
    public static final String TEST_NAMESPACE_RULE = "testing storage namespace must start with test-";
    public static final String NON_TEST_NAMESPACE_RULE = "production storage namespace must not start with test-";
    public static final String LOCAL_PROFILE_RULE = "local storage requires only local or test active profiles";
    private static final String BUCKET = "[a-z0-9][a-z0-9-]{1,61}[a-z0-9]";
    private static final String REGION = "[a-z]{2}(-[a-z]+)+-[0-9]";

    @Bean ObjectStorage objectStorage(StorageProperties properties) {
        if ("s3".equals(properties.provider())) {
            // The guard refuses an invalid region only after this bean exists, so the client must still be buildable.
            String region = matches(properties.s3().region(), REGION) ? properties.s3().region() : "unset-1";
            return new S3ObjectStorage(properties.s3().bucket(), region, properties.namespace());
        }
        Path root;
        try { root = Path.of(properties.localRoot() == null ? "" : properties.localRoot()); }
        catch (InvalidPathException invalid) { root = Path.of(""); }
        return new LocalObjectStorage(root, properties.namespace());
    }
    @Bean SmartInitializingSingleton storageGuard(StorageProperties properties, DeploymentEnvironment identity, Environment environment) {
        return () -> validate(properties, identity, environment.getActiveProfiles());
    }
    /**
     * Provider, then the bucket and region for {@code s3} or the root for {@code local}, namespace syntax, the Ticket 54
     * prefix rule keyed on the identity and, for {@code local} only, the profile rule.
     */
    static void validate(StorageProperties properties, DeploymentEnvironment identity, String... profiles) {
        boolean s3 = "s3".equals(properties.provider());
        if (!s3 && !"local".equals(properties.provider())) throw new IllegalStateException(PROVIDER_RULE);
        if (s3) {
            if (!matches(properties.s3().bucket(), BUCKET)) throw new IllegalStateException(BUCKET_RULE);
            if (!matches(properties.s3().region(), REGION)) throw new IllegalStateException(REGION_RULE);
        } else {
            try {
                if (properties.localRoot() == null || properties.localRoot().isBlank() || !Path.of(properties.localRoot()).isAbsolute()) throw new IllegalStateException(ROOT_RULE);
            } catch (InvalidPathException invalid) { throw new IllegalStateException(ROOT_RULE); }
        }
        String namespace = properties.namespace();
        if (!matches(namespace, "[a-z0-9][a-z0-9-]{0,62}")) throw new IllegalStateException(NAMESPACE_RULE);
        boolean testing = identity == DeploymentEnvironment.TESTING;
        if (testing && !namespace.startsWith("test-")) throw new IllegalStateException(TEST_NAMESPACE_RULE);
        if (!testing && namespace.startsWith("test-")) throw new IllegalStateException(NON_TEST_NAMESPACE_RULE);
        if (!s3 && (profiles.length == 0 || Arrays.stream(profiles).anyMatch(profile -> !List.of("local", "test").contains(profile)))) throw new IllegalStateException(LOCAL_PROFILE_RULE);
    }
    private static boolean matches(String value, String pattern) { return value != null && value.matches(pattern); }
}
