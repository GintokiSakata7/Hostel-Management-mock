import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  HeadBucketCommand,
  CreateBucketCommand
} from '@aws-sdk/client-s3';

let _s3Client: S3Client | null = null;
const _verifiedBuckets = new Set<string>();

function getS3Config() {
  const endpoint = process.env.AWS_ENDPOINT_URL_S3 || process.env.WS_ENDPOINT_URL_S3;
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  const region = process.env.AWS_REGION || 'ap-southeast-1';
  return { endpoint, accessKeyId, secretAccessKey, region };
}

export function isS3Configured(): boolean {
  const { endpoint, accessKeyId, secretAccessKey } = getS3Config();
  return Boolean(endpoint && accessKeyId && secretAccessKey);
}

export function getS3Client(): S3Client {
  if (_s3Client) return _s3Client;
  const { endpoint, accessKeyId, secretAccessKey, region } = getS3Config();
  if (!endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error('Neon S3 storage is not configured (missing AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, or AWS_SECRET_ACCESS_KEY)');
  }
  _s3Client = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true
  });
  return _s3Client;
}

export function getS3BucketName(logicalBucket: string): string {
  if (logicalBucket === 'aadhar' && process.env.NEON_S3_AADHAR_BUCKET) {
    return process.env.NEON_S3_AADHAR_BUCKET;
  }
  return process.env.NEON_S3_BUCKET || 'students';
}

export function buildS3ObjectKey(docType: string, id: string, safeName: string): string {
  const folder =
    docType === 'aadhar'
      ? 'aadhar'
      : docType === 'photo'
        ? 'photos'
        : docType === 'student_id'
          ? 'student-ids'
          : 'documents';
  return `${folder}/${id}_${safeName}`;
}

export async function ensureS3Bucket(bucketName: string): Promise<void> {
  if (_verifiedBuckets.has(bucketName)) return;
  const client = getS3Client();
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucketName }));
    _verifiedBuckets.add(bucketName);
  } catch (err: any) {
    const status = err?.$metadata?.httpStatusCode;
    if (status === 404 || err?.name === 'NotFound' || err?.Code === 'NoSuchBucket') {
      await client.send(new CreateBucketCommand({ Bucket: bucketName }));
      _verifiedBuckets.add(bucketName);
      console.log(`[Neon S3]: Created bucket "${bucketName}"`);
    } else {
      throw err;
    }
  }
}

export async function uploadBufferToS3(params: {
  bucketName: string;
  key: string;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  const client = getS3Client();
  await ensureS3Bucket(params.bucketName);
  await client.send(
    new PutObjectCommand({
      Bucket: params.bucketName,
      Key: params.key,
      Body: params.body,
      ContentType: params.contentType
    })
  );
}

export async function getBufferFromS3(bucketName: string, key: string): Promise<Buffer> {
  const client = getS3Client();
  const res = await client.send(
    new GetObjectCommand({
      Bucket: bucketName,
      Key: key
    })
  );
  if (!res.Body) {
    throw new Error('Empty S3 object body');
  }
  const bytes = await res.Body.transformToByteArray();
  return Buffer.from(bytes);
}

export async function deleteKeysFromS3(bucketName: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const client = getS3Client();

  for (let i = 0; i < keys.length; i += 1000) {
    const chunk = keys.slice(i, i + 1000);
    try {
      await client.send(
        new DeleteObjectsCommand({
          Bucket: bucketName,
          Delete: {
            Objects: chunk.map(Key => ({ Key })),
            Quiet: true
          }
        })
      );
    } catch (batchErr) {
      // Fallback to sequential deletes if provider restricts batch DeleteObjects
      for (const Key of chunk) {
        await client.send(new DeleteObjectCommand({ Bucket: bucketName, Key })).catch(e => {
          console.warn(`[Neon S3]: Failed deleting ${bucketName}/${Key}:`, e.message);
        });
      }
    }
  }
}
