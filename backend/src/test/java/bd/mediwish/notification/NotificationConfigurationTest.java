package bd.mediwish.notification;

import bd.mediwish.environment.DeploymentEnvironment;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.web.server.context.WebServerApplicationContext;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.AclEntry;
import java.nio.file.attribute.AclEntryPermission;
import java.nio.file.attribute.AclEntryType;
import java.nio.file.attribute.AclFileAttributeView;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Set;

import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static bd.mediwish.notification.NotificationConfiguration.CAPTURE_DIRECTORY_RULE;
import static bd.mediwish.notification.NotificationConfiguration.CAPTURE_PROFILE_RULE;
import static bd.mediwish.notification.NotificationConfiguration.LEASE_RULE;
import static bd.mediwish.notification.NotificationConfiguration.POSITIVE_RULE;
import static bd.mediwish.notification.NotificationConfiguration.PROVIDER_RULE;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

/** Ticket 26 U-N14: the start check's rules and exact messages, in order. */
class NotificationConfigurationTest {
    @TempDir
    Path directory;

    // U-N14
    @Test
    void eachBrokenSettingIsRefusedWithItsRule() throws IOException {
        String path = directory.toString();
        Duration lease = Duration.ofMinutes(2);
        Duration second = Duration.ofSeconds(1);
        for (String provider : new String[] {null, "", "CAPTURE"}) {
            refusedUnderTest("provider " + provider, settings(provider, path, lease, 10), PROVIDER_RULE);
        }
        Path regularFile = Files.createFile(directory.resolve("regular-file"));
        for (String configured : new String[] {null, "", "relative/capture", directory.resolve("missing").toString(),
                regularFile.toString(), "\0"}) {
            refusedUnderTest("directory " + configured, settings("capture", configured, lease, 10), CAPTURE_DIRECTORY_RULE);
        }
        refusedUnderTest("lease PT100S", settings("capture", path, Duration.ofSeconds(100), 10), LEASE_RULE);
        refusedUnderTest("lease PT2M with batch 50", settings("capture", path, lease, 50), LEASE_RULE);
        refusedUnderTest("no lease", settings("capture", path, null, 10), LEASE_RULE);
        refusedUnderTest("batch 0", timing(path, lease, second, second, 0), POSITIVE_RULE);
        refusedUnderTest("batch -1", timing(path, lease, second, second, -1), POSITIVE_RULE);
        for (Duration invalid : Arrays.asList(null, Duration.ZERO, second.negated())) {
            refusedUnderTest("provider timeout " + invalid, timing(path, lease, invalid, second, 10), POSITIVE_RULE);
            refusedUnderTest("retry base " + invalid, timing(path, lease, second, invalid, 10), POSITIVE_RULE);
            refusedUnderTest("poll interval " + invalid, limits(path, lease, invalid, 5), POSITIVE_RULE);
        }
        refusedUnderTest("attempts 0", limits(path, lease, second, 0), POSITIVE_RULE);
        refusedUnderTest("attempts -1", limits(path, lease, second, -1), POSITIVE_RULE);
        // A missing lease must not turn these into a NullPointerException.
        refusedUnderTest("no lease and no timeout", timing(path, null, Duration.ZERO, second, 10), POSITIVE_RULE);
        refusedUnderTest("no lease and no poll", limits(path, null, Duration.ZERO, 5), POSITIVE_RULE);

        accepted("lease PT101S", settings("capture", path, Duration.ofSeconds(101), 10));
        accepted("batch 1", timing(path, lease, second, second, 1));
        accepted("poll PT0.001S with one attempt", limits(path, lease, Duration.ofMillis(1), 1));

        unwritableDirectoryIsRefused();
    }

    /** Takes the write permission of a real directory away: {@code File.setWritable} does nothing on Windows. */
    private void unwritableDirectoryIsRefused() throws IOException {
        Path locked = Files.createDirectory(directory.resolve("unwritable"));
        var view = Files.getFileAttributeView(locked, AclFileAttributeView.class);
        List<AclEntry> acl = view == null ? null : view.getAcl();
        Set<PosixFilePermission> permissions = view == null ? Files.getPosixFilePermissions(locked) : null;
        try {
            if (view == null) {
                Files.setPosixFilePermissions(locked, PosixFilePermissions.fromString("r-xr-xr-x"));
            } else {
                var denied = new ArrayList<>(acl);
                denied.addFirst(AclEntry.newBuilder().setType(AclEntryType.DENY).setPrincipal(view.getOwner())
                        .setPermissions(AclEntryPermission.WRITE_DATA).build());
                view.setAcl(denied);
            }
            // The directory passes the other checks, so the refusal comes from the writable check alone.
            assertThat(Files.isDirectory(locked)).isTrue();
            assertThat(Files.isWritable(locked)).isFalse();

            refusedUnderTest("unwritable directory", settings("capture", locked.toString(), Duration.ofMinutes(2), 10),
                    CAPTURE_DIRECTORY_RULE);
        } finally {
            if (view == null) Files.setPosixFilePermissions(locked, permissions);
            else view.setAcl(acl);
        }
    }

    // Ticket 57 U-57-01
    @Test
    void captureNeedsTheTestingIdentityOrOnlyLocalOrTestProfiles() {
        var settings = settings("capture", directory.toString(), Duration.ofMinutes(2), 10);
        for (String[] profiles : new String[][] {{}, {"prod"}, {"test", "prod"}}) {
            String row = Arrays.toString(profiles);
            accepted("testing " + row, settings, TESTING, profiles);
            refused("production " + row, settings, CAPTURE_PROFILE_RULE, PRODUCTION, profiles);
        }
        for (String[] profiles : new String[][] {{"test"}, {"local", "test"}}) {
            accepted("production " + Arrays.toString(profiles), settings, PRODUCTION, profiles);
        }
    }

    @Test
    void theRulesAreCheckedInOrder() {
        var relative = settings("capture", "relative", Duration.ZERO, 10);
        refused("provider first", settings("", "relative", Duration.ZERO, 10), PROVIDER_RULE, PRODUCTION, "prod");
        refused("then profile", relative, CAPTURE_PROFILE_RULE, PRODUCTION, "prod");
        refused("then directory", relative, CAPTURE_DIRECTORY_RULE, PRODUCTION, "test");
        refused("testing keeps the other rules", relative, CAPTURE_DIRECTORY_RULE, TESTING);
    }

    @Test
    void theCheckRunsBeforeTheWebServerStartsAndOnStart() {
        var invalid = new NotificationConfiguration.StartCheck(settings("", directory.toString(),
                Duration.ofMinutes(2), 10), PRODUCTION, new String[] {"test"});
        assertThat(invalid.getPhase()).isLessThan(WebServerApplicationContext.START_STOP_LIFECYCLE_PHASE);
        assertThatThrownBy(invalid::start).hasMessage(PROVIDER_RULE);
        assertThat(invalid.isRunning()).isFalse();
        var valid = new NotificationConfiguration.StartCheck(settings("capture", directory.toString(),
                Duration.ofMinutes(2), 10), PRODUCTION, new String[] {"test"});
        valid.start();
        assertThat(valid.isRunning()).isTrue();
    }

    @Test
    void theGatewayBeanIsBuiltWithoutIoForAnyDirectory() {
        var configuration = new NotificationConfiguration();
        for (String path : new String[] {null, "", "\0", directory.resolve("missing").toString()}) {
            assertThat(configuration.captureNotificationGateway(settings("capture", path, Duration.ofMinutes(2), 10)))
                    .isNotNull();
        }
    }

    private static void refused(String row, NotificationProperties settings, String rule,
                                DeploymentEnvironment identity, String... profiles) {
        assertThat(catchThrowable(() -> NotificationConfiguration.validate(settings, identity, profiles))).as(row)
                .isInstanceOf(IllegalStateException.class).hasMessage(rule);
    }

    private static void refusedUnderTest(String row, NotificationProperties settings, String rule) {
        refused(row, settings, rule, PRODUCTION, "test");
    }

    private static void accepted(String row, NotificationProperties settings) {
        accepted(row, settings, PRODUCTION, "test");
    }

    private static void accepted(String row, NotificationProperties settings, DeploymentEnvironment identity,
                                 String... profiles) {
        assertThatCode(() -> NotificationConfiguration.validate(settings, identity, profiles)).as(row)
                .doesNotThrowAnyException();
    }

    private static NotificationProperties settings(String provider, String directory, Duration lease, int batchSize) {
        return new NotificationProperties(provider, directory, false, Duration.ofSeconds(5), lease,
                Duration.ofSeconds(10), 5, Duration.ofSeconds(30), batchSize);
    }

    private static NotificationProperties timing(String directory, Duration lease, Duration providerTimeout,
                                                 Duration retryBase, int batchSize) {
        return new NotificationProperties("capture", directory, false, Duration.ofSeconds(5), lease, providerTimeout,
                5, retryBase, batchSize);
    }

    private static NotificationProperties limits(String directory, Duration lease, Duration pollInterval,
                                                 int maxAttempts) {
        return new NotificationProperties("capture", directory, false, pollInterval, lease, Duration.ofSeconds(10),
                maxAttempts, Duration.ofSeconds(30), 10);
    }
}
