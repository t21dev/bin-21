# Self-Hosting Guide

Deploy your own instance of Bin 21 on your infrastructure.

## Prerequisites

- **Node.js 20+**
- **Persistent disk** — for the SQLite file holding paste metadata and, by default, the paste content
- **S3-compatible object storage** (optional) — Cloudflare R2, AWS S3, MinIO, Backblaze B2, etc., if you'd rather keep paste content in a bucket

No database or cache server is required. Paste metadata lives in a SQLite file; rate limiting is in-memory.

> **Single instance only.** SQLite plus in-memory rate limiting means you cannot run multiple replicas against one database file. If you need horizontal scaling, swap `lib/db/index.ts` for a networked database and `lib/rate-limit.ts` for a shared store.

## Environment Variables

Copy `.env.example` to `.env` and configure:

### Database (optional)

```env
DATABASE_PATH=/data/bin21.db
```

Path to the SQLite file. Defaults to `./.data/bin21.db`. Point this at a **persistent** location — a container's ephemeral filesystem will lose every paste on restart. The file and its schema are created automatically on first boot (migrations run from `lib/db/index.ts`).

Back this file up. It is the only copy of your paste metadata. Because SQLite runs in WAL mode, copy it with `sqlite3 bin21.db ".backup out.db"` rather than `cp`, which can capture a torn write.

### Paste content storage

Paste content is stored either as **files on disk** or in an **S3-compatible bucket**.

```env
STORAGE_DRIVER=       # fs | s3 | unset
STORAGE_PATH=/data/storage
```

With `STORAGE_DRIVER` unset, Bin 21 uses S3 when the `S3_*` (or `R2_*`) variables are set and the filesystem otherwise, so a home-lab install needs no bucket at all. Set it to pick one explicitly; `s3` without credentials fails at startup instead of falling back.

**Filesystem.** Each paste is one file under `STORAGE_PATH`. The default is a `storage` folder next to the SQLite file (`/data/storage` when `DATABASE_PATH=/data/bin21.db`), so both live on the same volume and one backup covers both. In production the path must be absolute and its parent must exist; the app refuses to write to an unmounted path.

Switching drivers does not move existing content: pastes created under the old driver become unreadable. Copy the objects across first (the bucket key `pastes/<id>` is the file path `<STORAGE_PATH>/pastes/<id>`).

#### S3-compatible bucket

```env
S3_ENDPOINT=https://s3.us-east-1.amazonaws.com
S3_ACCESS_KEY_ID=your-access-key
S3_SECRET_ACCESS_KEY=your-secret-key
S3_BUCKET=bin21-pastes
S3_REGION=auto
S3_FORCE_PATH_STYLE=
```

Any S3-compatible store works with no code changes: AWS S3, Cloudflare R2, MinIO, Backblaze B2 or a Railway Bucket. Set `S3_ENDPOINT` to the provider's endpoint:

| Provider | `S3_ENDPOINT` | `S3_REGION` | `S3_FORCE_PATH_STYLE` |
|---|---|---|---|
| AWS S3 | `https://s3.<region>.amazonaws.com` | the bucket's region | empty |
| Cloudflare R2 | `https://<account-id>.r2.cloudflarestorage.com` | `auto` | empty |
| MinIO | `http://minio:9000` (or your MinIO URL) | `auto` | `true` |
| Backblaze B2 | `https://s3.<region>.backblazeb2.com` | the bucket's region | empty |
| Railway Bucket | `${{Bucket.ENDPOINT}}` (the template sets it) | `auto` | empty |

The bucket must exist and the key needs read and write access to it.

The older R2-only variables (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`) still work. They are used only when the `S3_*` values are empty, and the endpoint is built from `R2_ACCOUNT_ID`.

### Application (required)

```env
NEXT_PUBLIC_APP_URL=https://paste.example.com
```

The public URL where your instance is accessible. Used for paste links and OpenGraph metadata. It is read at **build time**, so pass it when you build the image (below) and rebuild after changing it.

### Security (recommended)

```env
IP_HASH_SALT=generate-with-openssl-rand-hex-32
BOT_PROTECTION_ENABLED=true
```

Generate a salt with `openssl rand -hex 32`. Bot protection enables honeypot fields and time-based detection.

### Expired-paste janitor (recommended)

```env
JANITOR_ENABLED=true
```

Expired pastes always read as "not found", but something has to reclaim them. This starts an in-process sweep every 15 minutes that deletes expired rows **and their objects from your bucket**.

Set it only on the deployed instance. A development machine configured against your production bucket will happily reclaim live storage.

### Admin analytics (optional)

```env
ADMIN_TOKEN=generate-with-openssl-rand-hex-32
```

Enables a dashboard at `/admin` with paste/view totals, language mix, size distribution, and activity over time. Leave it unset and the route returns a genuine 404 — the page does not exist. Authentication is a single token compared with a fixed-length digest, stored in an httpOnly cookie; login attempts are throttled to 5 per 5 minutes per IP.

## Deployment Options

### Option 1: Docker

The repo ships a `Dockerfile` (multi-stage, `node:24-slim`). Three things to know about the image:

- **`lib/db/migrations`** must be copied: migrations are read from disk at boot. Without them the app cannot create its schema.
- **`.output` is all you need from the build.** Nitro traces the server's dependencies into `.output/server/node_modules`. Shiki, better-sqlite3 and @vercel/og are kept as real packages there (see `traceDeps` in `vite.config.ts`), because Shiki loads grammars on demand and better-sqlite3 is a native addon. Build in the same image/platform you run in.
- **`--max-old-space-size=256`** caps the V8 heap so garbage collection runs early instead of letting memory drift toward the container limit.

Build and run:

```bash
docker build --build-arg NEXT_PUBLIC_APP_URL=https://paste.example.com -t bin21 .
docker run -p 3000:3000 -v bin21data:/data --env-file .env bin21
```

The `-v` is not optional. Without a volume the SQLite file (and file-stored paste content) lives in the container's writable layer and every paste is lost on restart.

With no `S3_*` variables in `.env`, paste content is stored as files in the same volume, under `/data/storage`. That is the whole setup for a home lab: one container, one volume.

### Option 2: Docker Compose

A single service plus a volume for the SQLite file. Drop the `S3_*` lines to store paste content on the volume too:

```yaml
services:
  app:
    build:
      context: .
      args:
        NEXT_PUBLIC_APP_URL: https://paste.example.com
    ports:
      - "3000:3000"
    environment:
      DATABASE_PATH: /data/bin21.db
      NEXT_PUBLIC_APP_URL: https://paste.example.com
      S3_ENDPOINT: https://<account-id>.r2.cloudflarestorage.com
      S3_ACCESS_KEY_ID: your-access-key
      S3_SECRET_ACCESS_KEY: your-secret-key
      S3_BUCKET: bin21-pastes
      S3_REGION: auto
      IP_HASH_SALT: change-me
      BOT_PROTECTION_ENABLED: "true"
      JANITOR_ENABLED: "true"
    volumes:
      - bin21data:/data

volumes:
  bin21data:
```

Start the stack:

```bash
docker compose up -d
```

No schema step is needed — migrations run on boot.

> Do not scale this service (`docker compose up --scale app=2`). Multiple instances writing one SQLite file over a shared volume will corrupt it, and each would keep its own rate-limit counters.

### Option 3: Manual (Node.js)

```bash
git clone https://github.com/t21dev/bin-21.git
cd bin-21
npm install
cp .env.example .env
# Edit .env with your configuration

npm run build      # Build for production (outputs .output/)
npm start          # Start on port 3000 (migrations run on boot; set PORT to change)
```

Use pm2 to keep the app running:

```bash
npm install -g pm2
pm2 start npm --name bin21 -- start
pm2 save
pm2 startup
```

## Reverse Proxy

Put Bin 21 behind a reverse proxy for SSL termination. Minimal nginx config:

```nginx
server {
    listen 80;
    server_name paste.example.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name paste.example.com;

    ssl_certificate /etc/letsencrypt/live/paste.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/paste.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }
}
```

The `X-Forwarded-For` and `X-Real-IP` headers are important — the rate limiter uses them to identify clients.

## Using MinIO for fully local storage

The built-in filesystem driver (above) is the simplest fully local option. If you want an S3 API anyway, [MinIO](https://min.io) is a drop-in S3-compatible store.

Add to your Docker Compose:

```yaml
  minio:
    image: minio/minio
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin
    ports:
      - "9000:9000"
      - "9001:9001"
    volumes:
      - miniodata:/data
```

Then point the app at it, with no code changes:

```yaml
      S3_ENDPOINT: http://minio:9000
      S3_ACCESS_KEY_ID: minioadmin
      S3_SECRET_ACCESS_KEY: minioadmin
      S3_BUCKET: bin21-pastes
      S3_REGION: auto
      S3_FORCE_PATH_STYLE: "true"
```

Create the `bin21-pastes` bucket once in the MinIO console (`http://localhost:9001`), and change the MinIO root password before exposing it.

## Database Management

Migrations in `lib/db/migrations` are applied automatically on boot, so a deploy needs no schema step.

- `npm run db:generate` — generate a SQL migration after editing `lib/db/schema.ts` (commit the result)
- `npm run db:push` — push the schema directly without a migration file (dev shortcut only)
- `npm run db:studio` — visual database browser for inspecting data

### Backups

The SQLite file is the only copy of your paste metadata. Back it up with SQLite's own API rather than a file copy — WAL mode means `cp` can capture a torn write:

```bash
sqlite3 /data/bin21.db ".backup /backups/bin21-$(date +%F).db"
```

With the filesystem driver, also back up `STORAGE_PATH` (`/data/storage` by default). Paste files are written once and never modified, so a plain copy or `rsync` is safe.

On Railway, enable automated volume backups.

## Updating

```bash
git pull origin main
npm install
npm run build
# Restart your server / container (migrations apply on boot)
```

## Troubleshooting

- **Shiki or better-sqlite3 errors at runtime** — check that `.output/server/node_modules` contains `shiki`, `@shikijs` and `better-sqlite3`. They are traced there by `traceDeps` in `vite.config.ts`; do not remove those entries.
- **`DATABASE_PATH ... is a relative path` on boot** — in production the path must be absolute (e.g. `/data/bin21.db`) so data lands on the mounted volume.
- **S3 connection errors** — check `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE` (`true` for MinIO), then verify your access key, secret key, and bucket name. Ensure the bucket exists and credentials have read/write permissions.
- **All pastes disappear on restart** — `DATABASE_PATH` is pointing at ephemeral storage. Mount a volume and point it there.
- **`no such table: pastes`** — the `lib/db/migrations` directory is missing from the deployed image. Migrations are read from disk at boot; copy that folder.
- **`SQLITE_CANTOPEN`** — the process cannot write to the directory holding `DATABASE_PATH`. Check the mount exists and is writable by the container user.
- **`SQLITE_BUSY` / database is locked** — more than one process is writing the file. Run exactly one instance; do not scale the service.
- **`invalid ELF header` / `NODE_MODULE_VERSION` mismatch on boot** — `better-sqlite3` is a native addon built for a specific platform and Node major version. Rebuild inside the target image (`npm rebuild better-sqlite3`) rather than copying `node_modules` across platforms.
- **Rate limiter not working** — if behind a reverse proxy, ensure `X-Forwarded-For` or `X-Real-IP` headers are passed. The rate limiter falls back to `127.0.0.1` when no client IP is detected.
- **`/admin` returns 404** — `ADMIN_TOKEN` is unset. That is the intended behaviour when it's not configured.
- **Expired pastes never disappear from storage** — `JANITOR_ENABLED` is not `true`. They already read as "not found"; the janitor is what reclaims the row and the object.
