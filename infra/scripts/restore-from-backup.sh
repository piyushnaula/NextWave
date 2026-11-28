#!/usr/bin/env sh
# Disaster recovery: restore a nightly dump over the LIVE database.
#
#   infra/scripts/restore-from-backup.sh                 # lists the dumps in the backup bucket
#   infra/scripts/restore-from-backup.sh db/2026/10/nextwave-20261022T213000Z.dump
#
# Destructive: it replaces every table. It stops the API and worker first, asks you to type the
# database name, restores with --clean, then starts them again. Run it from the repo root on the
# production VM. The regular restore TEST (Admin › System) never touches the live database; use
# that to check backups, and this script only when you really need the data back.
set -eu

COMPOSE="docker compose -f infra/compose.prod.yml --env-file infra/prod.env"
KEY="${1:-}"

# Lists or downloads through the worker container, which already has the S3 credentials.
s3() {
  $COMPOSE exec -T worker node -e "
    const { S3Client, ListObjectsV2Command, GetObjectCommand } = require('@aws-sdk/client-s3');
    const s3 = new S3Client({ region: process.env.S3_REGION, endpoint: process.env.S3_ENDPOINT, forcePathStyle: true,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY } });
    const Bucket = process.env.BACKUP_S3_BUCKET;
    (async () => {
      if (process.argv[1] === 'list') {
        const r = await s3.send(new ListObjectsV2Command({ Bucket, Prefix: 'db/' }));
        for (const o of (r.Contents || []).sort((a, b) => b.LastModified - a.LastModified)) console.log(o.Key, Math.round(o.Size / 1048576) + ' MB');
      } else {
        const r = await s3.send(new GetObjectCommand({ Bucket, Key: process.argv[1] }));
        r.Body.pipe(process.stdout);
      }
    })().catch((e) => { console.error(e.message); process.exit(1); });
  " "$1"
}

if [ -z "$KEY" ]; then
  echo "Dumps in the backup bucket (newest first):"
  s3 list
  echo
  echo "Run again with the key of the dump to restore."
  exit 0
fi

printf 'This REPLACES the live database with %s.\nType the database name (nextwave) to continue: ' "$KEY"
read -r answer
[ "$answer" = "nextwave" ] || { echo "Cancelled."; exit 1; }

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
echo "Downloading…"
s3 "$KEY" > "$TMP"
[ -s "$TMP" ] || { echo "Download failed or empty."; exit 1; }

echo "Stopping API and worker…"
$COMPOSE stop api worker nginx

echo "Restoring…"
$COMPOSE exec -T postgres pg_restore -U nextwave -d nextwave --clean --if-exists --no-owner --no-privileges --exit-on-error --single-transaction < "$TMP"

echo "Applying any newer migrations, then starting again…"
$COMPOSE run --rm migrate
$COMPOSE up -d api worker nginx
echo "Done. Check Admin › System and the audit log."
