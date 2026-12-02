# Encrypted backup and recovery

Generate a separate 32-byte random backup key and load its hex value as `VEILCARD_BACKUP_KEY` through your environment or secret manager. Keep it outside the backup files. Quiesce checkout before taking coordinated snapshots.

```sh
docker compose stop api
node infra/backup.mjs backup wallet.veil wallet
node infra/backup.mjs backup engine.veil engine
docker compose start api
```

The script calls `pg_dump` using a compressed custom format, encrypts it with AES-256-GCM, includes an authenticated source label, and requires a new output file. It supports archives up to 256 MiB. The app's `.env` contains the key used to open protected wallet fields. Preserve it privately with the backup key kept separately.

Verify each archive into a fresh database:

```sh
node infra/backup.mjs restore wallet.veil wallet restore_wallet_01
node infra/backup.mjs restore engine.veil engine restore_engine_01
docker compose exec -T wallet-db psql -U veilcard -d restore_wallet_01 -c 'SELECT count(*) FROM "PaymentRequest";'
```

The script authenticates the entire archive before creating the target database. A target name must start with `restore_`, and PostgreSQL refuses if it already exists. To switch deployments, update the wallet database URL and the appropriate Hyperswitch database names in a private Compose override, then start services and check the restored ledger and configuration. Revoke restored sessions before resuming access if a backup may contain valid sessions.

Fauxpay maintains temporary sandbox processor state in the engine Redis volume. A SQL-only restore keeps wallet and engine records and can lose in-flight connector state or refund eligibility. Preserve the `engine-redis` volume in a coordinated encrypted infrastructure backup if those test transactions must survive. Wallet Redis holds rate limits and transient enrollment data that can be recreated.
