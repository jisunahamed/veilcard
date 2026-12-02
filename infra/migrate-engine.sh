#!/bin/sh
set -eu
test -n "$(find /migrations -name up.sql -print -quit)"
psql -X -v ON_ERROR_STOP=1 -c 'CREATE TABLE IF NOT EXISTS __diesel_schema_migrations (version varchar(50) PRIMARY KEY NOT NULL, run_on timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP);'
applied=$(psql -X -Atc 'SELECT version FROM __diesel_schema_migrations')
for migration in /migrations/*/up.sql; do
  directory=${migration%/up.sql}
  version=$(basename "$directory" | cut -d_ -f1 | tr -d '-')
  case "$version" in ''|*[!0-9a-zA-Z]*) echo "Invalid migration version: $version" >&2; exit 1;; esac
  if printf '%s\n' "$applied" | grep -Fxq "$version"; then
    continue
  fi
  if [ -f "$directory/metadata.toml" ] && rg_pattern='run_in_transaction[[:space:]]*=[[:space:]]*false' && grep -Eq "$rg_pattern" "$directory/metadata.toml"; then
    psql -X -v ON_ERROR_STOP=1 -f "$migration" -c "INSERT INTO __diesel_schema_migrations(version) VALUES ('$version')"
  else
    psql -X -v ON_ERROR_STOP=1 -1 -f "$migration" -c "INSERT INTO __diesel_schema_migrations(version) VALUES ('$version')"
  fi
  applied="$applied
$version"
done
psql -X -v ON_ERROR_STOP=1 -f /wallet-engine-config.sql
