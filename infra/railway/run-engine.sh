#!/bin/sh
set -eu
for attempt in $(seq 1 40); do
  if psql -XAtc 'SELECT 1' >/dev/null 2>&1; then break; fi
  if [ "$attempt" -eq 40 ]; then echo "Hyperswitch PostgreSQL is not ready" >&2; exit 1; fi
  sleep 3
done
sh /migrate-engine.sh
export ROUTER__SUPERPOSITION__ENDPOINT=http://127.0.0.1:1
export ROUTER__SUPERPOSITION__BACKUP_FILE_PATH=/local/config/superposition_local.toml
exec /local/bin/router -f /local/config/docker_compose.toml
