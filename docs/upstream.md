# Upstream versions and connector compatibility

VeilCard uses the Hyperswitch v1 Rust router for merchant setup, payment intents, connector selection, confirmation, sync and refunds. The Compose stack applies the router's own PostgreSQL migrations and runs the upstream Superposition bootstrap. The wallet uses the documented Fauxpay test fixtures from server-side code and reads provider outcomes. [Local setup](https://github.com/juspay/hyperswitch/blob/v1.131.0/docs/try_local_system.md) · [Test cards](https://github.com/juspay/hyperswitch-docs/blob/6b4306d2f722da7dad938c8bf3bf4506fa75d689/other-features/connectors/activate-connector-on-hyperswitch/test-a-payment-with-connector.md)

Hyperswitch Suite v1.25 identifies router v1.131.0. Suite supplies version and deployment guidance. The standalone vault uses signed and encrypted requests and needs separately provisioned keys. The encryption service is a distinct key-management service. The candidate versions in [the version manifest](../upstream.lock.json) are based on upstream release information. The vault and encryption service version combination remains unverified in VeilCard. The four code repositories declare Apache-2.0. The docs repository is linked as a reference and has no identified repository-wide license. [Suite changelog](https://github.com/juspay/hyperswitch-suite/blob/v1.25/CHANGELOG.md) · [Card Vault](https://github.com/juspay/hyperswitch-card-vault/tree/v0.9.0) · [Encryption Service](https://github.com/juspay/hyperswitch-encryption-service/tree/v0.1.14)

| Capability | Status | Dependency |
| --- | --- | --- |
| Local orchestration | Implemented | Self-hosted Hyperswitch and Fauxpay |
| Provider token enrollment | Blocked | An approved processor or vault flow with hosted card enrollment and credential lifecycle APIs |
| Live payment acceptance | Blocked | Processor account, contract and production credentials, authenticated callbacks, verified reconciliation and currency support |
| Checkout at ordinary merchants | Blocked | Issuing or network-token provider with authorization controls, token or card provisioning, and an applicable funding arrangement |
| External secure Card Vault | Blocked | Deployment, PostgreSQL migrations, JWS/JWE keys and verification with the pinned router |
| External Encryption Service | Blocked | Deployment, key management configuration and authenticated router integration |

Fauxpay supports simulated payment and refund flows. Any connector operation without confirmed support remains unverified. The live provider interface allows an adapter to return identifiers and masked details after enrollment. The runtime only starts the local adapter. Provider tokenization, settlement, card issuance and network verification require an authorized provider integration.
