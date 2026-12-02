# Security report

| Control | Implementation |
| --- | --- |
| Owner access | One database owner row, bootstrap token, Argon2id password hash, mandatory time-based second factor, replay protection |
| Session | 256-bit random token, digest stored at rest, expiry, HttpOnly/Secure/SameSite Strict cookie and revocation |
| Request protection | Exact Origin validation for writes, JSON body size cap, strict input schemas, parameterized queries, Redis rate limits |
| Secrets | Random deployment secrets, AES-256-GCM with associated context for TOTP, connector key, and synthetic funding reference |
| Network | Caddy HTTPS, loopback listener, SSH forwarding, isolated databases and no router publishing in base Compose |
| Logs | Wallet audit events record event names and opaque identifiers. The connector uses warning-level logs. Merchant checkout only receives synthetic identity tokens |
| Recovery | Authenticated encrypted PostgreSQL snapshots and restoration to a fresh database |

The sandbox sends only upstream test card fixtures to Fauxpay. It has no endpoint for entering a PAN or CVV. In-app access shares a single owner session across wallet and Merchant Lab. Merchant Lab receives a checkout-specific catalogue shape. It does not need database, connector or funding-source credentials.

The database role deployed by the PostgreSQL image owns its own database and migrations. The Compose stack restricts connectivity, while privilege separation between runtime and migration roles remains open. Audit records are append-only through the API and are mutable by operators with database access. This implementation has no independent PCI or security assessment.

Keep the local Caddy CA private. Distribute only the public root certificate. The `.env` file and backup key should travel through separate private storage. A restored `.env` must preserve the encryption key and Hyperswitch key material from the same deployment.
