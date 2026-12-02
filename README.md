# VeilCard

VeilCard is a single-owner, self-hosted payment sandbox. Create synthetic funding sources, give each virtual identity its own spending policy, and exercise checkout and refunds through the self-hosted Hyperswitch Fauxpay test connector. Virtual identities use `vc_test_` tokens accepted by Merchant Lab. Ordinary merchant checkouts require credentials issued by an authorized provider.

## Local deployment

Install Git, Node.js 24, Docker Engine or Desktop, and Docker Compose v2. Run these from the repository root:

```sh
node infra/prepare.mjs
docker compose up -d --build
docker compose ps -a
```

`prepare.mjs` checks out the pinned Hyperswitch tag under `.upstream` and generates `.env` on first use. Keep `.env` private and preserve it across restarts. The engine migration service can take several minutes on a new database. `engine-migrate` and `superposition-init` should exit successfully. The API starts separately and retries connector initialization until the engine is ready. The default Superposition seed uses the baseline defaults from the upstream local setup guide. Set `HYPER_SEED_MODE=full` to seed all upstream configurations and overrides.

Caddy serves [the wallet](https://localhost:8443/) over HTTPS on loopback. Establish trust in its CA using your operating system's certificate settings. Export only the public certificate:

```sh
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./veilcard-local-root.crt
```

Open the wallet and use `WALLET_BOOTSTRAP_TOKEN` from `.env` to enroll. Set an owner password, add the displayed key to your authenticator using time-based SHA-1, six digits, and a 30-second period, then verify an authenticator code. Subsequent sign-ins require both the password and an unused code.

Open **Wallet** and add a synthetic funding source. Open **Virtual Cards** and create an identity. In **Payment Lab**, open Merchant Lab, add a product, select a card and scenario, and submit. The receipt shows what the connector returned. **Transactions** shows each payment and refund event.

## Private VPS

Keep the supplied loopback binding and connect with SSH port forwarding from your workstation:

```sh
ssh -N -L 8443:127.0.0.1:8443 your-vps
```

Open [the forwarded wallet](https://localhost:8443/) and import the public Caddy CA from the VPS. The browser must use the same HTTPS origin specified by `WALLET_ORIGIN`. Keep the router, databases and Redis on their Compose networks. Dependents use internal DNS, and only Caddy is published.

## Verification

```sh
npm ci
npm run db:generate
npm run build:api
npm run build
npm test
```

For direct router smoke tests, use the loopback-only verification Compose overlay on a test host:

```sh
docker compose -f compose.yml -f infra/compose.verify.yml up -d hyperswitch
node --env-file=.env infra/smoke-engine.mjs
```

Run Playwright against a disposable deployment before any owner enrollment. Install Chromium with `npx playwright install chromium`. Set `VEILCARD_TEST_URL` to the test instance's configured HTTPS origin and `VEILCARD_TEST_BOOTSTRAP` to its bootstrap token. Then run `npm run test:e2e`. Browser test traces can contain the disposable enrollment credentials.

- [Architecture and payment behavior](docs/architecture.md)
- [API and request examples](docs/api.md)
- [Security report](docs/security.md)
- [Backup and recovery](docs/backup.md)
- [Railway with Supabase PostgreSQL](docs/railway-supabase.md)
- [Upstream versions and connector compatibility](docs/upstream.md)
- [Test execution report](docs/tests.md)
