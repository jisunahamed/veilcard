# Test execution report

Verification ran on Windows with Docker Desktop's Linux engine. The test wallet used a disposable PostgreSQL database. Real connector tests refer to the locally deployed Fauxpay simulator and involve no funds.

| Check | Status | Evidence |
| --- | --- | --- |
| Unit tests | TESTED | Vitest passed 17 tests covering spend limits, policy periods, state normalization, encryption integrity and TOTP |
| PostgreSQL and Redis bring-up | TESTED | Wallet and engine containers started. Wallet Prisma migration applied |
| Hyperswitch migrations | TESTED | Upstream migration job completed with exit code 0 after fixing Windows startup issues |
| Supabase migrations | TESTED | Verified TLS to the Supavisor session pooler. Read back two completed Prisma migrations in `veilcard`, 565 Hyperswitch migrations in `veilcard_engine`, and zero invalid engine indexes. Supabase's `anon` and `authenticated` roles have no usage privilege on either schema |
| Supabase-backed Hyperswitch | TESTED | Ran the Railway engine image locally against the Supavisor session pooler and local Superposition and Redis. Router health returned HTTP 200, and Fauxpay test payment and refund both succeeded |
| Hyperswitch Core and Fauxpay | TESTED | Pinned v1.131.0 router returned HTTP 200. Merchant and connector initialization succeeded. A synthetic USD payment and refund both returned `succeeded` in the direct router smoke test |
| Wallet HTTPS | TESTED | Caddy returned HTTP 200 for the wallet shell and API health in the local verification environment |
| Anonymous API access | TESTED | Caddy returned HTTP 401 for an unauthenticated request to `/api/state` |
| Browser and API checkout | TESTED | After correcting the refund route, Playwright passed the complete local scenario in 29 seconds. It verified owner enrollment and revocation, funding isolation, two independent cards, a successful checkout and refund, a real Fauxpay decline, frozen and expired cards, limit and merchant restrictions, concurrent admission, idempotency and subscription billing |
| Wallet backup and restore | TESTED | Encrypted dump restored into a fresh database. The original Prisma migration name could be queried from the restored database |
| Timeout recovery and reconciliation | TESTED | Test dropped the response after Fauxpay reported success. The wallet held the single-use card, reused the payment ID, retrieved the original result and consumed the card without sending another confirmation |
| Secure standalone vault and encryption service | BLOCKED | External service wiring and validation remain open |
| Authorized live provider | BLOCKED | A provider account, integration contract and live provisioning credentials are required |

The production dependency audit found vulnerabilities in the initial pins. The Next.js, NestJS, Swagger, Zod and Vitest versions were updated. The follow-up audit reported five findings, including four high findings in the Prisma CLI dependency chain and one low finding in the test toolchain. The Prisma findings remain open pending a supported major-version migration.

An initial browser run passed owner enrollment and failed while waiting for the Hyperswitch service. Subsequent router checks found a missing required callback configuration, a stale cached miss, and an updated upstream admin authorization header. Those issues were corrected before the direct router smoke test.
