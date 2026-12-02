#!/bin/sh
set -eu
test -n "$(find /migrations -name up.sql -print -quit)"
script=$(mktemp)
trap 'rm -f "$script"' EXIT
cat > "$script" <<'SQL'
SELECT pg_try_advisory_lock(hashtextextended('veilcard-engine-migrations:' || current_schema(), 0)) AS migration_lock
\gset
\if :migration_lock
\else
DO $$ BEGIN RAISE EXCEPTION 'Another Hyperswitch schema migration is running'; END $$;
\endif
CREATE TABLE IF NOT EXISTS __diesel_schema_migrations (
  version varchar(50) PRIMARY KEY NOT NULL,
  run_on timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP
);
SQL
for migration in /migrations/*/up.sql; do
  directory=${migration%/up.sql}
  version=$(basename "$directory" | cut -d_ -f1 | tr -d '-')
  case "$version" in ''|*[!0-9a-zA-Z]*) echo "Invalid migration version: $version" >&2; exit 1;; esac
  case "$migration" in *[!a-zA-Z0-9_./-]*) echo "Invalid migration path" >&2; exit 1;; esac
  transaction=true
  if [ -f "$directory/metadata.toml" ] && grep -Eq 'run_in_transaction[[:space:]]*=[[:space:]]*false' "$directory/metadata.toml"; then
    transaction=false
  fi
  {
    printf "SELECT NOT EXISTS (SELECT FROM __diesel_schema_migrations WHERE version = '%s') AS run_migration\n" "$version"
    printf '\\gset\n\\if :run_migration\n'
    if "$transaction"; then printf 'BEGIN;\n'; fi
    printf '\\i %s\n' "$migration"
    printf "INSERT INTO __diesel_schema_migrations(version) VALUES ('%s');\n" "$version"
    if "$transaction"; then printf 'COMMIT;\n'; fi
    printf '\\endif\n'
  } >> "$script"
done
printf '\\i /wallet-engine-config.sql\n' >> "$script"
psql -X -v ON_ERROR_STOP=1 -q -f "$script"
