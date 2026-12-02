#!/bin/sh
set -eu
schema=${HYPER_DATABASE_SCHEMA:-public}
case "$schema" in ''|[0-9]*|*[!a-z0-9_]*) echo "Invalid Hyperswitch database schema" >&2; exit 1;; esac
export PGOPTIONS="-c search_path=$schema"
export ROUTER__MULTITENANCY__TENANTS__PUBLIC__SCHEMA="$schema"
export ROUTER__MULTITENANCY__TENANTS__PUBLIC__ACCOUNTS_SCHEMA="$schema"
export ROUTER__MULTITENANCY__GLOBAL_TENANT__SCHEMA="$schema"
if [ -n "${SUPABASE_DB_CA_PEM:-}" ]; then
  PGSSLROOTCERT=$(mktemp)
  printf '%s\n' "$SUPABASE_DB_CA_PEM" > "$PGSSLROOTCERT"
  export PGSSLROOTCERT
  export PGSSLMODE=verify-full
fi
for attempt in $(seq 1 40); do
  if psql -XAtc 'SELECT 1' >/dev/null 2>&1; then break; fi
  if [ "$attempt" -eq 40 ]; then echo "Hyperswitch PostgreSQL is not ready" >&2; exit 1; fi
  sleep 3
done
test "$(psql -XAtc 'SELECT current_schema()')" = "$schema"
sh /migrate-engine.sh
export ROUTER__SUPERPOSITION__ENDPOINT="${ROUTER__SUPERPOSITION__ENDPOINT:?Set the private Superposition URL}"
export ROUTER__SUPERPOSITION__BACKUP_FILE_PATH=/local/config/superposition_local.toml
exec /local/bin/router -f /local/config/docker_compose.toml
