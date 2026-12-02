# Architecture

| Module | Responsibility | Interface |
| --- | --- | --- |
| Personal Wallet | Owner dashboard, funding, cards, policies, ledger, subscriptions and settings | Next.js and same-origin HTTPS |
| Merchant Lab | Checkout with a server-priced catalogue, cart, test scenarios and receipts | Separate Next.js route at `/merchant` |
| Wallet API | Authentication, validation and API routing | NestJS at `/api` |
| Funding Source Manager | Synthetic reference creation, masked metadata, enable/disable and default selection | `Wallet`, `/api/funding` |
| Virtual Card Manager | Independent identity, expiry, profile, status, policy and color | `Wallet`, `/api/cards` |
| Token Mapping | Looks up a virtual token and opens the corresponding scoped encrypted funding reference | Prisma and `SecretBox` |
| Spending Policy Engine | Checks merchant, category, currency, recurrence, expiry and limits | `evaluate`, PostgreSQL row locks |
| Orchestration Adapter | Owns the Hyperswitch requests and normalizes actual outcomes | `PaymentProcessor` |
| Hyperswitch Core | Creates intents, routes to Fauxpay and handles connector APIs | Private HTTP on the engine network |
| Card Vault | Official confidential card storage | External vault integration pending. Local router uses its documented mock-locker configuration |
| Encryption Service | Official key management | External service integration pending. Wallet fields use scoped AES-GCM encryption |
| Transaction Ledger | Records reservations and events, authorization, capture and refunds | PostgreSQL and `/api/transactions` |
| Notification Service | Persists owner payment notices and read state | `Notification` and `/api/notifications` |
| Security and Audit | Owner enrollment, sessions, rate limiting and audit events | `Security`, Redis and PostgreSQL |

Hyperswitch uses a dedicated PostgreSQL database and Redis. Superposition provides engine configuration. The wallet has its own database and Redis. Caddy routes authenticated application requests to NestJS and serves the UI through Next.js. Live mode has only provider and processor interface definitions. The runtime accepts local synthetic funding and the single Fauxpay connector.

## Payment behavior

The Merchant Lab submits product IDs and quantities, a test token, a currency and an idempotency key. The wallet prices the cart from its catalogue, locks the virtual-card and funding rows, records the request, and checks limits in one transaction. A reservation counts against limits until the payment is declined, cancelled, reversed, or policy-rejected. Captured volume remains counted after a refund so a refund cannot reset a limit. Daily, weekly and monthly windows use UTC and weeks start Monday.

A separate provider call creates an unconfirmed payment intent with a deterministic ID. Confirmation is sent once after intent creation. A lost response leaves an observable `UNKNOWN` entry and retains the reservation. Reconciliation retrieves the same provider ID and applies the recorded status. An ambiguous intent that still reports `requires_payment_method`, or an unavailable upstream payment, stays held for investigation. The wallet never submits a second confirmation to resolve an ambiguous response.

Permanent cards remain reusable. Disposable and single-use cards reserve themselves on the first admitted attempt and become consumed after capture. Temporary cards expire at their configured instant. Subscription cards require recurring permission. Merchant-specific cards use one configured merchant. Budget-restricted cards require a monetary limit.

Authorization, capture, cancellation, reversal and authentication are mapped from the provider lifecycle. The availability of individual operations depends on the connector. Local subscriptions are owner-triggered recurring scenarios. Fauxpay uses a synthetic transaction each time. Subscriptions have no external mandate or automatic billing schedule.

All monetary amounts are integer minor units. The UI displays currencies independently. Catalogue numeric prices are fixed per currency for test convenience. The ledger keeps refunds alongside the original captured payment and reports gross captured spend by currency.
