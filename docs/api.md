# API

The signed-in owner can fetch `/api/openapi.json`. The API requires the signed-in browser session except for health, enrollment and login. State-changing requests require an `Origin` header matching `WALLET_ORIGIN`. Send JSON with `Content-Type: application/json`.

| Method and path | Function |
| --- | --- |
| GET `/api/health`, `/api/auth/status` | Service readiness and owner setup state |
| POST `/api/auth/enroll`, `/api/auth/enroll/verify` | Start and verify setup |
| POST `/api/auth/login`, `/api/auth/logout`, `/api/auth/revoke` | Sign in and revoke current or all sessions |
| GET `/api/state`, `/api/system` | Wallet data and infrastructure health |
| GET or POST `/api/funding`, PATCH `/api/funding/{id}` | Query, add and manage funding |
| GET or POST `/api/cards`, PATCH `/api/cards/{id}` | Query, create, freeze and configure identities |
| GET `/api/lab/catalogue`, POST `/api/lab/orders` | Read products and submit a checkout |
| GET `/api/transactions`, GET `/api/transactions/{id}` | Read the payment ledger and event stream |
| POST `/api/transactions/{id}/{capture\|cancel\|reconcile}` | Change or reconcile a payment |
| POST `/api/transactions/{id}/refunds`, POST `/api/refunds/{id}/reconcile` | Submit or reconcile a refund |
| GET or POST `/api/subscriptions`, PATCH `/api/subscriptions/{id}` | Read, create, pause and resume subscriptions |
| POST `/api/subscriptions/{id}/bill` | Trigger a subscription test charge |
| GET `/api/security/audit`, PATCH `/api/notifications/{id}` | Read audit events and acknowledge notices |

Add `Idempotency-Key` to checkout, refund and billing requests. Use a random UUID per intended action and reuse it for retries. Reusing the key with a different payload yields 409. In-flight retries return the same payment, potentially before its final status.

Example `POST /api/lab/orders` request:

```json
{
  "merchantId": "fieldnotes",
  "items": [{ "productId": "notebook", "quantity": 1 }],
  "token": "vc_test_<40 lowercase hexadecimal characters>",
  "currency": "USD",
  "scenario": "success",
  "manual": false
}
```

Connector scenarios are `success`, `decline` and `challenge`. A policy rejection is a recorded payment result with its own reason. A request rejected at validation uses an HTTP error. Ledger pagination uses the last payment ID as the `cursor` query parameter.
