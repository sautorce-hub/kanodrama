#!/usr/bin/env bash
# Backup harian database KanoDrama (pg_dump custom format). Dijalankan via cron.
# Kredensial dibaca dari DATABASE_URL di .env saat runtime, tidak disimpan/dicetak di sini.
# Retensi 7 hari. File backup mode 600 di direktori mode 700.
set -euo pipefail
umask 077
APP_DIR=/home/ubuntu/kanodrama
BACKUP_DIR=/home/ubuntu/backups/kanodrama
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
# Cegah dua backup jalan bersamaan
exec 9>"$BACKUP_DIR/.backup.lock"
if ! flock -n 9; then
  echo "$(date -Iseconds) backup dilewati: proses lain sedang jalan"
  exit 0
fi
read_env() {
  KEY="$1" python3 -c '
import os, pathlib
key = os.environ["KEY"]
for line in pathlib.Path("/home/ubuntu/kanodrama/.env").read_text().splitlines():
    line = line.strip()
    if line.startswith(key + "="):
        v = line.split("=", 1)[1].strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'\''":
            v = v[1:-1]
        print(v)
        break
'
}
URL="$(read_env DATABASE_URL)"
if [ -z "$URL" ]; then
  echo "$(date -Iseconds) backup GAGAL: DATABASE_URL tidak ditemukan di .env" >&2
  exit 1
fi
SSL_MODE="$(read_env PGSSLMODE || true)"
if [ -n "$SSL_MODE" ]; then
  export PGSSLMODE="$SSL_MODE"
fi
TS="$(date +%Y%m%d_%H%M)"
FILE="$BACKUP_DIR/kanodrama_${TS}.dump"
TMP="$FILE.tmp"
trap 'rm -f "$TMP"' EXIT
pg_dump -Fc "$URL" -f "$TMP"
# Verifikasi: dump harus bisa dibaca kembali sebelum dianggap jadi
pg_restore --list "$TMP" >/dev/null
chmod 600 "$TMP"
mv "$TMP" "$FILE"
trap - EXIT
# Retensi 7 hari
find "$BACKUP_DIR" -name 'kanodrama_*.dump' -mtime +6 -delete
echo "$(date -Iseconds) backup OK: $FILE ($(stat -c%s "$FILE") bytes)"
