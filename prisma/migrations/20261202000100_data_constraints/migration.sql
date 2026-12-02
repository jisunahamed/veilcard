ALTER TABLE "Owner" ADD CONSTRAINT "Owner_single_owner" CHECK (id = 1);
ALTER TABLE "ApplicationSettings" ADD CONSTRAINT "ApplicationSettings_single_row" CHECK (id = 1);
ALTER TABLE "ApplicationSettings" ADD CONSTRAINT "ApplicationSettings_default_funding_fkey"
  FOREIGN KEY ("defaultFundingId") REFERENCES "FundingSource"(id) ON DELETE SET NULL;
ALTER TABLE "FundingSource" ADD CONSTRAINT "FundingSource_masked_expiry" CHECK (last4 ~ '^[0-9]{4}$' AND month BETWEEN 1 AND 12 AND year BETWEEN 2000 AND 2199);
ALTER TABLE "VirtualPaymentIdentity" ADD CONSTRAINT "VirtualPaymentIdentity_test_token" CHECK (token ~ '^vc_test_[a-f0-9]{40}$');
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_amount_positive" CHECK (amount > 0);
ALTER TABLE "Authorization" ADD CONSTRAINT "Authorization_amount_positive" CHECK (amount > 0);
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_amount_positive" CHECK (amount > 0);
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_amount_positive" CHECK (amount > 0);
ALTER TABLE "SpendingPolicy" ADD CONSTRAINT "SpendingPolicy_limits_positive"
  CHECK ("perPayment" > 0 AND daily > 0 AND weekly > 0 AND monthly > 0 AND lifetime > 0 AND count > 0);
