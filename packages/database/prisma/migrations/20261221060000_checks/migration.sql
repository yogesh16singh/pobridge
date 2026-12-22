ALTER TABLE "app"."Brand"
  ADD CONSTRAINT "Brand_threshold_nonnegative" CHECK ("approvalThresholdPaise" >= 0);

ALTER TABLE "app"."PurchaseOrderRevision"
  ADD CONSTRAINT "PurchaseOrderRevision_source_positive" CHECK ("sourceRevision" >= 1);

ALTER TABLE "app"."PurchaseOrderItem"
  ADD CONSTRAINT "PurchaseOrderItem_line_positive" CHECK ("lineNumber" >= 1);

ALTER TABLE "app"."ProcessingAttempt"
  ADD CONSTRAINT "ProcessingAttempt_number_positive" CHECK ("attemptNumber" >= 1);

ALTER TABLE "simulator"."SimOrder"
  ADD CONSTRAINT "SimOrder_money_nonnegative" CHECK ("subtotalPaise" >= 0 AND "taxPaise" >= 0 AND "grandTotalPaise" >= 0);

ALTER TABLE "simulator"."SimOrderItem"
  ADD CONSTRAINT "SimOrderItem_quantity_positive" CHECK (quantity > 0),
  ADD CONSTRAINT "SimOrderItem_money_nonnegative" CHECK ("unitPricePaise" >= 0 AND "lineTotalPaise" >= 0);

ALTER TABLE "simulator"."SimPurchaseOrder"
  ADD CONSTRAINT "SimPurchaseOrder_revision_positive" CHECK ("sourceRevision" >= 1);
