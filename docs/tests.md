# Test execution report

Verification ran on Windows with Docker Desktop's Linux engine. The test wallet used a disposable PostgreSQL database. Real connector tests refer to the locally deployed Fauxpay simulator and involve no funds.

| Check | Status | Evidence |
| --- | --- | --- |
| Unit tests | TESTED | Vitest passed 17 tests covering spend limits, policy periods, state normalization, encryption integrity and TOTP |
| PostgreSQL and Redis bring-up | TESTED | Wallet and engine containers started. Wallet Prisma migration applied |
| Hyperswitch migrations | TESTED | Upstream migration job completed with exit code 0 after fixing Windows startup issues |
| Wallet HTTPS | TESTED | Caddy returned HTTP 200 for the wallet shell and API health in the local verification environment |
| Anonymous API access | TESTED | Caddy returned HTTP 401 for an unauthenticated request to `/api/state` |
| Wallet backup and restore | TESTED | Encrypted dump restored into a fresh database. The original Prisma migration name could be queried from the restored database |
| Secure standalone vault and encryption service | BLOCKED | External service wiring and validation remain open |
| Authorized live provider | BLOCKED | A provider account, integration contract and live provisioning credentials are required |

The production dependency audit found vulnerabilities in the initial pins. The Next.js, NestJS, Swagger, Zod and Vitest versions were updated. The follow-up audit reported five findings, including four high findings in the Prisma CLI dependency chain and one low finding in the test toolchain. The Prisma findings remain open pending a supported major-version migration.
