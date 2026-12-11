import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3'
import { ByteLRU } from '@/lib/lru'

let s3Client: S3Client | null = null

// Any S3-compatible store works. The generic S3_* variables win (a Railway
// Bucket, MinIO, AWS S3, B2); without them the R2_* variables are used, with the
// endpoint built from R2_ACCOUNT_ID.
const env = (name: string) => process.env[name]?.trim() || undefined

function getS3Client() {
  if (!s3Client) {
    const endpoint =
      env('S3_ENDPOINT') ??
      (env('R2_ACCOUNT_ID') ? `https://${env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com` : undefined)
    const accessKeyId = env('S3_ACCESS_KEY_ID') ?? env('R2_ACCESS_KEY_ID')
    const secretAccessKey = env('S3_SECRET_ACCESS_KEY') ?? env('R2_SECRET_ACCESS_KEY')
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'Object storage is not configured: set S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY ' +
          'and S3_BUCKET (or the R2_* variables). See .env.example.'
      )
    }
    s3Client = new S3Client({
      region: env('S3_REGION') ?? 'auto',
      endpoint,
      forcePathStyle: env('S3_FORCE_PATH_STYLE') === 'true',
      credentials: { accessKeyId, secretAccessKey },
    })
  }
  return s3Client
}

const BUCKET = env('S3_BUCKET') ?? env('R2_BUCKET_NAME') ?? 'bin21-pastes'

export async function uploadContent(key: string, content: string): Promise<void> {
  const client = getS3Client()
  await client.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: content,
      ContentType: 'text/plain; charset=utf-8',
    })
  )
}

/**
 * Recently read paste bodies. A paste's content never changes after creation,
 * so a hit is always correct; deleteContent evicts on burn/expiry. Skips an R2
 * round trip (~100-300ms) for popular pastes. Capped at 4MB of memory, and a
 * single entry over 1MB is never cached.
 */
const contentCache = new ByteLRU(4 * 1024 * 1024, 1024 * 1024)

export async function getContent(key: string): Promise<string> {
  const cached = contentCache.get(key)
  if (cached !== undefined) return cached

  const client = getS3Client()
  const response = await client.send(
    new GetObjectCommand({
      Bucket: BUCKET,
      Key: key,
    })
  )
  const body = (await response.Body?.transformToString('utf-8')) ?? ''
  contentCache.set(key, body)
  return body
}

export async function deleteContent(key: string): Promise<void> {
  contentCache.delete(key)
  const client = getS3Client()
  await client.send(
    new DeleteObjectCommand({
      Bucket: BUCKET,
      Key: key,
    })
  )
}
