/**
 * The SQLite file's path. Railway mounts a volume at /data; locally the DB
 * lives in .data/ (gitignored). Unset on Railway: use the attached volume
 * (Railway sets RAILWAY_VOLUME_MOUNT_PATH).
 *
 * Kept as a bare relative/absolute string: passing it through path.resolve()
 * makes the bundler trace the whole project into the server output.
 */
export function resolveDatabasePath(): string {
  const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH
  const configured = process.env.DATABASE_PATH || (volume ? `${volume.replace(/\/$/, '')}/bin21.db` : undefined)
  return configured || './.data/bin21.db'
}
