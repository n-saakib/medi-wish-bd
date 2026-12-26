package bd.mediwish.storage;

import bd.mediwish.testsupport.FakeAws;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.IOException;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

/** Ticket 79: the S3 adapter with the real SDK client against {@link FakeAws}. */
class S3ObjectStorageTest {
    private static final String NAMESPACE = "test-unit";
    private final String key = "products/" + UUID.randomUUID() + "/" + UUID.randomUUID() + ".png";
    private final String path = "/" + FakeAws.BUCKET + "/" + NAMESPACE + "/" + key;
    private final byte[] bytes = {1, 2, 3};
    private FakeAws aws;
    private S3ObjectStorage storage;

    @BeforeEach
    void start() throws IOException {
        aws = FakeAws.start();
        storage = new S3ObjectStorage(FakeAws.BUCKET, FakeAws.REGION, NAMESPACE);
    }

    @AfterEach
    void stop() throws IOException {
        storage.close();
        aws.close();
    }

    /** 3 MiB is the largest image; a body of 1 MiB or more is sent with {@code Expect: 100-continue}. */
    @ParameterizedTest
    @ValueSource(ints = {1, 3 * 1024 * 1024})
    void aCreatedObjectReadsBackByteForByte(int size) throws IOException {
        byte[] content = new byte[size];
        content[size - 1] = 7;

        // The fake refuses a PUT without If-None-Match: * or with a chunked body.
        assertThat(storage.put(key, content)).isEqualTo(ObjectStorage.PutResult.CREATED);
        // The bucket in the path and the namespace as the key prefix.
        assertThat(aws.objects()).containsOnlyKeys(path);
        var stored = storage.get(key).orElseThrow();
        assertThat(stored.length()).isEqualTo(size);
        assertThat(stored.content().readAllBytes()).isEqualTo(content);
        assertThat(storage.put(key, content)).isEqualTo(ObjectStorage.PutResult.ALREADY_PRESENT);
    }

    @Test
    void aTakenKeyIsNeverOverwritten() {
        storage.put(key, bytes);

        assertThatThrownBy(() -> storage.put(key, new byte[]{4})).isInstanceOf(ObjectConflictException.class);
        assertThat(aws.objects().get(path)).isEqualTo(bytes);
    }

    @Test
    void anObjectGoneBeforeTheComparisonOrAConcurrentWriteIsUnavailable() {
        // 412 with nothing stored: the following read finds no object.
        aws.fail("PUT", 412, "PreconditionFailed", 1);
        unavailable(() -> storage.put(key, bytes));
        // S3 answers 409 to a write that meets a concurrent delete.
        aws.fail("PUT", 409, "ConditionalRequestConflict", 1);
        unavailable(() -> storage.put(key, bytes));
        assertThat(aws.objects()).isEmpty();
    }

    @Test
    void onlyAMissingKeyIsEmpty() {
        assertThat(storage.get(key)).isEmpty();
        // A wrong bucket or policy must not look like a missing picture.
        aws.fail("GET", 404, "NoSuchBucket", 1);
        unavailable(() -> storage.get(key));
        aws.fail("GET", 403, "AccessDenied", 1);
        unavailable(() -> storage.get(key));
    }

    @Test
    void deletingTwiceSucceedsAndAFailedDeleteIsUnavailable() {
        storage.put(key, bytes);
        storage.delete(key);
        storage.delete(key);
        assertThat(aws.objects()).isEmpty();
        aws.fail("DELETE", 403, "AccessDenied", 1);
        unavailable(() -> storage.delete(key));
    }

    @Test
    void anInvalidKeyMakesNoRequest() {
        for (String invalid : new String[]{null, "../x", "products/a/../../b.png", "test-other/" + key}) {
            assertThatThrownBy(() -> storage.put(invalid, bytes)).isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> storage.get(invalid)).isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> storage.delete(invalid)).isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(aws.requests()).isEmpty();
    }

    @Test
    void oneFailedAttemptIsRepeatedOnce() {
        aws.fail("PUT", 503, "SlowDown", 1);
        assertThat(storage.put(key, bytes)).isEqualTo(ObjectStorage.PutResult.CREATED);
        long before = puts();

        aws.fail("PUT", 503, "SlowDown", FakeAws.ALWAYS);
        unavailable(() -> storage.put(key, bytes));
        assertThat(puts() - before).isEqualTo(2);
    }

    @Test
    void aStallEndsInTimeAsUnavailable() {
        // Stored first, so that the credentials are fetched and a GET has a body to stop in.
        storage.put(key, new byte[4096]);

        aws.stall("PUT", FakeAws.Stall.NO_ANSWER, FakeAws.ALWAYS);
        unavailableInTime(() -> storage.put(key, bytes));
        aws.stall("GET", FakeAws.Stall.NO_ANSWER, FakeAws.ALWAYS);
        unavailableInTime(() -> storage.get(key));
        aws.stall("GET", FakeAws.Stall.HALF_BODY, FakeAws.ALWAYS);
        unavailableInTime(() -> storage.get(key));
        // Every read gets a byte in time, so only the limit on the whole call ends this one.
        aws.stall("GET", FakeAws.Stall.DRIP, FakeAws.ALWAYS);
        unavailableInTime(() -> storage.get(key));
        aws.stall("DELETE", FakeAws.Stall.NO_ANSWER, FakeAws.ALWAYS);
        unavailableInTime(() -> storage.delete(key));
    }

    @Test
    void aStoredButUnansweredWriteIsRecognisedByTheRetry() {
        aws.stall("PUT", FakeAws.Stall.NO_ANSWER, 1);

        assertThat(storage.put(key, bytes)).isEqualTo(ObjectStorage.PutResult.ALREADY_PRESENT);
        assertThat(puts()).isEqualTo(2);
    }

    /**
     * A second request waits for the first one's credential fetch. Interrupted there, the SDK throws an
     * IllegalStateException and not one of its own exceptions.
     */
    @Test
    void anInterruptWhileWaitingForCredentialsIsUnavailable() throws Exception {
        aws.stallMetadata();
        var firstOutcome = new AtomicReference<Throwable>();
        var first = getOnItsOwnThread(firstOutcome);
        while (first.isAlive() && aws.requests().isEmpty()) Thread.sleep(10);
        var secondOutcome = new AtomicReference<Throwable>();
        var second = getOnItsOwnThread(secondOutcome);
        Thread.sleep(300);
        second.interrupt();
        second.join(Duration.ofSeconds(5));
        first.join(Duration.ofSeconds(10));

        assertThat(firstOutcome.get()).isInstanceOf(StorageUnavailableException.class).hasNoCause().hasMessage(null);
        assertThat(secondOutcome.get()).isInstanceOf(StorageUnavailableException.class).hasNoCause().hasMessage(null);
    }

    private Thread getOnItsOwnThread(AtomicReference<Throwable> outcome) {
        return Thread.ofPlatform().start(() -> outcome.set(catchThrowable(() -> storage.get(key))));
    }

    private long puts() {
        return aws.requests().stream().filter(request -> request.isS3() && request.method().equals("PUT")).count();
    }

    /** No cause and no message: nothing of AWS can reach a log or a response. */
    private static void unavailable(ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOf(StorageUnavailableException.class).hasNoCause().hasMessage(null);
    }

    private static void unavailableInTime(ThrowingCallable call) {
        long started = System.nanoTime();
        unavailable(call);
        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(5));
    }
}
