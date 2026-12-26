package bd.mediwish.storage;

import software.amazon.awssdk.auth.credentials.InstanceProfileCredentialsProvider;
import software.amazon.awssdk.awscore.retry.AwsRetryStrategy;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Exception;

import java.io.ByteArrayInputStream;
import java.time.Duration;
import java.util.Arrays;
import java.util.Optional;

/**
 * Objects in one private bucket under {@code <namespace>/}, reached with the EC2 instance role only. Every failure is a
 * bare {@link StorageUnavailableException}: nothing is logged and no AWS detail is passed on.
 */
public final class S3ObjectStorage implements ObjectStorage, AutoCloseable {
    private final S3Client client;
    private final String bucket;
    private final String namespace;

    public S3ObjectStorage(String bucket, String region, String namespace) {
        this.bucket = bucket;
        this.namespace = namespace;
        this.client = S3Client.builder()
                .region(Region.of(region))
                // Only the instance role: keys in the environment, system properties or profile files are never read.
                .credentialsProvider(InstanceProfileCredentialsProvider.create())
                .httpClientBuilder(UrlConnectionHttpClient.builder()
                        .connectionTimeout(Duration.ofSeconds(1)).socketTimeout(Duration.ofSeconds(1)))
                // The bytes are already in memory: send them plain, with a checksum header.
                .serviceConfiguration(S3Configuration.builder().chunkedEncodingEnabled(false).build())
                // A write holds a database lock, and a second writer gives up after the JDBC socketTimeout of 3 s.
                .overrideConfiguration(o -> o.apiCallTimeout(Duration.ofMillis(2500))
                        .apiCallAttemptTimeout(Duration.ofMillis(1200))
                        .retryStrategy(AwsRetryStrategy.standardRetryStrategy().toBuilder().maxAttempts(2).build()))
                .build();
    }

    @Override public PutResult put(String key, byte[] bytes) {
        String objectKey = objectKey(key);
        try {
            client.putObject(r -> r.bucket(bucket).key(objectKey).ifNoneMatch("*"), RequestBody.fromBytes(bytes));
            return PutResult.CREATED;
        } catch (S3Exception refused) {
            // 412: the key is taken. Decided on the status, because the error body of a large upload can be lost.
            if (refused.statusCode() != 412) throw new StorageUnavailableException();
        } catch (RuntimeException failed) {
            throw new StorageUnavailableException();
        }
        byte[] stored = read(objectKey).orElseThrow(StorageUnavailableException::new);
        if (Arrays.equals(stored, bytes)) return PutResult.ALREADY_PRESENT;
        throw new ObjectConflictException();
    }

    @Override public Optional<StoredObject> get(String key) {
        return read(objectKey(key)).map(bytes -> new StoredObject(bytes.length, new ByteArrayInputStream(bytes)));
    }

    @Override public void delete(String key) {
        String objectKey = objectKey(key);
        try {
            client.deleteObject(r -> r.bucket(bucket).key(objectKey));
        } catch (RuntimeException failed) {
            throw new StorageUnavailableException();
        }
    }

    @Override public void close() { client.close(); }

    private String objectKey(String key) {
        ObjectKeys.check(key);
        return namespace + "/" + key;
    }

    /**
     * The whole object, so that the time limits cover the body and a failure comes before any answer has started. Not
     * only SDK exceptions: a thread interrupted while it waits for credentials gets an IllegalStateException.
     */
    private Optional<byte[]> read(String objectKey) {
        try {
            return Optional.of(client.getObjectAsBytes(r -> r.bucket(bucket).key(objectKey)).asByteArrayUnsafe());
        } catch (NoSuchKeyException absent) {
            return Optional.empty();
        } catch (RuntimeException failed) {
            throw new StorageUnavailableException();
        }
    }
}
