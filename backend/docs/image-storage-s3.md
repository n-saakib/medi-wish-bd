# Image storage in S3

Operator steps for Ticket 79 (`APP_STORAGE_PROVIDER=s3`). Code: [`S3ObjectStorage`](src/main/java/bd/mediwish/storage/S3ObjectStorage.java.md), settings rules: [`StorageConfiguration`](src/main/java/bd/mediwish/storage/StorageConfiguration.java.md).
**Nothing below has been created by the project. The owner does it as part of Ticket 57, once per environment.** Each environment has its own VM (Ticket 57): an instance has one role, and that role reaches one bucket. Replace `BUCKET` and `NAMESPACE`. The testing namespace must start with `test-`; the production namespace must not.

1. **Bucket.** One private bucket per environment, in the region of the server (`ap-south-1`). Name without dots. Keep the defaults: all four Block Public Access settings on, ACLs disabled, and SSE-S3 encryption, which is [the default for every bucket](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html).
2. **Versioning off** (the default). In a bucket with versioning, a delete [only adds a delete marker](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DeletingObjects.html): a removed picture disappears from the shop, but its bytes stay and cost money.
3. **HTTPS only.** Bucket policy:

   ```json
   {"Version": "2012-10-17", "Statement": [{
     "Sid": "HttpsOnly", "Effect": "Deny", "Principal": "*", "Action": "s3:*",
     "Resource": ["arn:aws:s3:::BUCKET", "arn:aws:s3:::BUCKET/*"],
     "Condition": {"Bool": {"aws:SecureTransport": "false"}}}]}
   ```

4. **Role.** Create an IAM role for EC2 with only this policy, so that it allows only the image bucket, and attach it to the instance (on the testing server: [step 4 of the hosted testing page](hosted-testing.md#4-server)):

   ```json
   {"Version": "2012-10-17", "Statement": [
     {"Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::BUCKET/NAMESPACE/*"},
     {"Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::BUCKET"}]}
   ```

   Do not add a prefix condition to `s3:ListBucket`: a missing picture could then answer 503 instead of 404.
5. **Instance metadata.** Set IMDSv2 to *Required* and the hop limit to **2**. The backend runs in a container, and with a limit of 1 [the answer might not reach it](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instancedata-data-retrieval.html#imds-considerations). Both can be changed on a running instance. Other containers on the same machine can then also use this role, so give the role nothing else.
6. **Settings of the backend.** `APP_STORAGE_PROVIDER=s3`, `APP_STORAGE_NAMESPACE=NAMESPACE`, `APP_STORAGE_S3_BUCKET=BUCKET`, `APP_STORAGE_S3_REGION=ap-south-1`. Never create an access key, and set no `AWS_*` variable.
7. **Check.** The start makes no AWS call, so a wrong role shows only at the first picture. Upload a picture and see it in the shop and in the bucket under `NAMESPACE/products/`. Remove it: its address answers 404 within 60 seconds and the object is gone. Then check the policy for a missing picture: upload another one, delete its object in the bucket by hand, and open its address in a private window. It must answer 404; a 503 means the role lacks `s3:ListBucket`. Remove that picture in the shop afterwards. (An address of a picture that never existed does not reach S3 and shows nothing.)
8. **If uploads answer 503,** check in this order: the role is attached; the hop limit is 2; bucket and region are right; the policy names the right bucket and namespace; the server can reach S3 on port 443. The log does not name the cause, on purpose.

**Changing the provider moves no files.** Pictures stored under the other provider answer 404 until it is switched back.

**Cost in `ap-south-1`,** from the [AWS price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonS3/current/ap-south-1/index.csv) published 2026-12-14, read 2026-12-26, before tax:

| Item | Price | Example month | Cost |
| --- | --- | --- | --- |
| Storage, S3 Standard | $0.025 per GB | 5,000 pictures of 0.5 MB, 2.5 GB | $0.06 |
| Uploads (PUT) | $0.005 per 1,000 | 10,000 | $0.05 |
| Views (GET) | $0.004 per 10,000 | 300,000 | $0.12 |
| S3 to a server in the same region | [free](https://aws.amazon.com/s3/pricing/) | | $0.00 |
| **Total** | | | **about $0.23** |

The example numbers are assumptions. Internet traffic from the server to customers costs the same with either provider: [100 GB a month free](https://aws.amazon.com/ec2/pricing/on-demand/), then $0.1093 per GB.
