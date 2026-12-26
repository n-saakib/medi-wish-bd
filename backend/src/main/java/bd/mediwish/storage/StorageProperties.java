package bd.mediwish.storage;
import org.springframework.boot.context.properties.ConfigurationProperties;
@ConfigurationProperties("app.storage")
public record StorageProperties(String provider, String localRoot, String namespace, S3 s3) {
    public StorageProperties {
        if (s3 == null) s3 = new S3(null, null);
    }
    /** Used only with provider {@code s3}. There is no key setting: access comes from the instance role. */
    public record S3(String bucket, String region) {}
}
