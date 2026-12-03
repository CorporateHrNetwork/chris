#!/usr/bin/env bash
set -euo pipefail
umask 077

work=$(mktemp -d)
source_name="cca-fixture-$(openssl rand -hex 8)"
trap 'docker rm -fv "$source_name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
image=${CCA_FICTIONAL_REHEARSAL_IMAGE:-postgres:17}
docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
docker run --rm -d --name "$source_name" --network none \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev \
  -e POSTGRES_HOST_AUTH_METHOD=trust "$image" -c listen_addresses= >/dev/null
for ((attempt=0; attempt<45; attempt++)); do
  if docker exec "$source_name" sh -ec 'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres' >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec "$source_name" psql -X -U postgres -v ON_ERROR_STOP=1 -c \
  'CREATE TABLE fictional_service (id integer PRIMARY KEY); INSERT INTO fictional_service VALUES (1), (2);'
export BACKUP_PASSPHRASE
BACKUP_PASSPHRASE=$(openssl rand -hex 24)
docker exec "$source_name" pg_dump -U postgres -Fc --schema=public |
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -out "$work/fixture.enc"
docker rm -fv "$source_name" >/dev/null
digest=$(sha256sum "$work/fixture.enc" | cut -c1-64)
printf '{"sha256":"%s"}\n' "$digest" >"$work/manifest.json"
if ! python3 "$(dirname "$0")/restore.py" "$work/fixture.enc" --manifest "$work/manifest.json" \
  --image "$image" --report "$work/verified.json"; then
  if [[ -f "$work/verified.json" ]]; then
    python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("failure", "Restore failed"))' "$work/verified.json"
  fi
  exit 1
fi
python3 - "$work/verified.json" <<'PY'
import json
import sys
with open(sys.argv[1], encoding="utf-8") as report:
    evidence = json.load(report)
assert evidence["status"] == "restored"
assert evidence["integrity"] == evidence["cleanup"] == "passed"
assert ["public", "fictional_service", 2] in evidence["inventory"]["tables"]
print("Isolated fictional archive and PostgreSQL integrity verified.")
PY
