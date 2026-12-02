#!/bin/sh
set -eu

tr -d '\r' < /seed_superposition.sh > /tmp/upstream-seed.sh
case "${HYPER_SEED_MODE:-local}" in
  full) exec bash /tmp/upstream-seed.sh ;;
  file)
    awk '/^sanitize_seed\(\) \{/ {copy=1} copy {print} copy && /^}$/ {exit}' /tmp/upstream-seed.sh > /tmp/sanitize-seed.sh
    test -s /tmp/sanitize-seed.sh
    # The pinned baseline assigns position 21 to both this dimension and flow_name.
    printf '\nsanitize_seed | sed '\''s/^merchant_connector_id = { position = 21,/merchant_connector_id = { position = 22,/'\''\n' >> /tmp/sanitize-seed.sh
    exec bash /tmp/sanitize-seed.sh
    ;;
  local) ;;
  *) echo "HYPER_SEED_MODE must be local, full or file" >&2; exit 1 ;;
esac

# The official setup guide lists the three baseline defaults. Reuse its POST
# pipeline and TOML sanitization, including all dimension definitions.
line='SEED_JSON=$(toml_to_json)'
test "$(grep -Fxc "$line" /tmp/upstream-seed.sh)" -eq 1
recording='# Seed the Deja recording sampler: cohort dimension + override'
test "$(grep -Fxc "$recording" /tmp/upstream-seed.sh)" -eq 1
awk -v target="$line" -v recording="$recording" '
  $0 == target { print "SEED_JSON=$(toml_to_json | jq -f /seed-local.jq)"; next }
  $0 == recording { print "echo \"Local seeding complete!\""; exit }
  { print }
' /tmp/upstream-seed.sh > /tmp/local-seed.sh
exec bash /tmp/local-seed.sh
