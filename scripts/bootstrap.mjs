#!/usr/bin/env node
// One command after `npm install`: writes .env from .env.example (with a generated ADMIN_TOKEN),
// starts MinIO in Docker and creates the bucket. Never overwrites an existing .env.
// The SQLite database and its tables are created by the app on first start.
import { execSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'

const say = (msg) => console.log(`bootstrap: ${msg}`)

// 1. .env
if (existsSync('.env')) {
  say('.env already exists, leaving it as it is')
} else {
  copyFileSync('.env.example', '.env')
  const env = readFileSync('.env', 'utf8').replace(/^ADMIN_TOKEN=$/m, `ADMIN_TOKEN=${randomBytes(24).toString('hex')}`)
  writeFileSync('.env', env)
  say('wrote .env from .env.example, with a new ADMIN_TOKEN (sign in at /admin with it)')
}

// Read the storage settings the app will use.
const vars = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])
)
const endpoint = vars.S3_ENDPOINT
if (!endpoint || !/localhost|127\.0\.0\.1/.test(endpoint)) {
  say(`storage is not local (${endpoint ? 'S3_ENDPOINT' : 'R2_*'}), skipping MinIO`)
  say('done. Next: npm run dev, then open http://localhost:3000')
  process.exit(0)
}

// 2. MinIO in Docker
try {
  execSync('docker info', { stdio: 'ignore' })
} catch {
  console.error('bootstrap: Docker is not running. Start Docker Desktop (or the Docker daemon), then run `npm run bootstrap` again.')
  process.exit(1)
}
say('starting MinIO (docker compose up -d minio)')
execSync('docker compose up -d minio', { stdio: 'inherit' })

// 3. The bucket (MinIO takes a few seconds to accept requests)
const s3 = new S3Client({
  endpoint,
  region: vars.S3_REGION || 'auto',
  forcePathStyle: true,
  credentials: { accessKeyId: vars.S3_ACCESS_KEY_ID, secretAccessKey: vars.S3_SECRET_ACCESS_KEY },
})
const Bucket = vars.S3_BUCKET || 'bin21-pastes'
for (let i = 0; ; i++) {
  try {
    await s3.send(new HeadBucketCommand({ Bucket }))
    say(`bucket "${Bucket}" is ready`)
    break
  } catch (e) {
    if (e?.$metadata?.httpStatusCode === 404) {
      await s3.send(new CreateBucketCommand({ Bucket }))
      say(`created bucket "${Bucket}"`)
      break
    }
    if (i >= 30) throw new Error(`MinIO did not answer at ${endpoint}: ${e?.message ?? e}`)
    await sleep(1000)
  }
}
say('done. Next: npm run dev, then open http://localhost:3000')
