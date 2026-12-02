#!/bin/sh
set -eu
: "${DB_HOST:?Set Supabase host and port}" "${DB_USER:?Set Supabase database user}" "${DB_PASSWORD:?Set Supabase database password}"
PGSSLROOTCERT=$(mktemp)
printf '%s\n' "${SUPABASE_DB_CA_PEM:?Set the Supabase database CA certificate}" > "$PGSSLROOTCERT"
export PGSSLROOTCERT
export PGSSLMODE=verify-full

/app/superposition &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
trap 'exit 0' INT TERM
SUPERPOSITION_URL="http://127.0.0.1:${PORT:-8080}" SEED_FILE=/seed.toml HYPER_SEED_MODE=local sh /seed-engine.sh
wait "$pid"
