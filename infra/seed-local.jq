."default-configs" |= with_entries(select(
  .key == "payments.requires_cvv" or
  .key == "payments.implicit_customer_update" or
  .key == "payouts.payout_tracker_mapping"
)) |
.overrides = []
