# Railway with Supabase PostgreSQL

Railway runs the VeilCard frontend and API, Hyperswitch Core, and Redis. Supabase stores the wallet and Hyperswitch PostgreSQL data. The wallet and engine use separate private schemas and database roles in a Supabase project. The browser only calls the owner-authenticated wallet API.

## Database initialization

Use a dedicated Supabase project or choose two unused schema and role names in an existing project. Use `veilcard` and `veilcard_engine` by default. Create narrowly scoped PostgreSQL login roles, make each role the owner of its schema, and leave both schemas outside the Supabase Data API's exposed schemas. Use credentials with URL-safe characters for Hyperswitch.

Configure VeilCard's Railway service variables with the wallet role's connection URL and Supabase's database root certificate. Keep both in Railway service variables. Configure Hyperswitch separately with its own role. Choose the direct PostgreSQL endpoint on port 5432 and enable outbound IPv6 on both services if the endpoint is IPv6-only. Supabase's session pooler also uses port 5432 and is an IPv4 option. Test Hyperswitch's schema startup options before adopting the pooler.

| Railway service | Variable configuration |
| --- | --- |
| VeilCard | `DATABASE_URL` with `schema=veilcard` and an appropriate `connection_limit`. Set `SUPABASE_DB_CA_PEM` to the Supabase database CA certificate |
| Hyperswitch | `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE`, `SUPABASE_DB_CA_PEM` and `HYPER_DATABASE_SCHEMA=veilcard_engine` |
| Hyperswitch router | Set the `HOST`, `PORT`, `USERNAME`, `PASSWORD` and `DBNAME` fields in each `ROUTER__MASTER_DATABASE__*`, `ROUTER__REPLICA_DATABASE__*`, `ROUTER__ACCOUNTS_DATABASE__*` and `ROUTER__GLOBAL_DATABASE__*` group |
| Hyperswitch configuration | Set `ROUTER__SUPERPOSITION__ENDPOINT` to the private Superposition service URL. Router v1.131 requires its experiments API at startup even when file-backed configuration is available |

VeilCard's container applies Prisma migrations. Hyperswitch applies the pinned upstream migrations plus the payment callback policy. Each process starts after its migration succeeds. Back up any existing application data before a cutover. Keep the existing encryption keys if moving encrypted wallet data.

Confirm both services started with the expected database role and schema, verify the wallet's PostgreSQL health, and run checkout and refund smoke tests. Once the Supabase deployment passes, remove the unused Railway PostgreSQL services and their volumes after confirming they contain no data to preserve. Redis uses separate logical databases for wallet operations and upstream Fauxpay state. SQL ledger records and application tables live in Supabase.

Railway project visibility and app ingress are independent. The project and source repo can stay private. Only the owner-facing wallet needs browser access. Keep Hyperswitch and Redis on Railway's internal network. For a wallet with no internet ingress, use a private access path before deploying the wallet without its Railway domain.
