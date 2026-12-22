-- Audit events are append-only. Demo reset may delete them only inside a transaction
-- that sets pobridge.allow_audit_reset.
CREATE OR REPLACE FUNCTION app.prevent_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('pobridge.allow_audit_reset', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Audit events are append-only';
END;
$$;

CREATE TRIGGER "AuditEvent_append_only"
BEFORE UPDATE OR DELETE ON app."AuditEvent"
FOR EACH ROW
EXECUTE FUNCTION app.prevent_audit_mutation();

-- Source revision payloads stay as received. supersededAt may change when a newer revision arrives.
CREATE OR REPLACE FUNCTION app.prevent_revision_payload_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."purchaseOrderId" IS DISTINCT FROM OLD."purchaseOrderId"
    OR NEW."sourceRevision" IS DISTINCT FROM OLD."sourceRevision"
    OR NEW."payloadHash" IS DISTINCT FROM OLD."payloadHash"
    OR NEW."rawPayload" IS DISTINCT FROM OLD."rawPayload"
    OR NEW."normalizedPayload" IS DISTINCT FROM OLD."normalizedPayload"
    OR NEW."marketplaceStatus" IS DISTINCT FROM OLD."marketplaceStatus"
    OR NEW."subtotalPaise" IS DISTINCT FROM OLD."subtotalPaise"
    OR NEW."taxPaise" IS DISTINCT FROM OLD."taxPaise"
    OR NEW."grandTotalPaise" IS DISTINCT FROM OLD."grandTotalPaise"
    OR NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt"
  THEN
    RAISE EXCEPTION 'Purchase order revisions are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "PurchaseOrderRevision_immutable"
BEFORE UPDATE ON app."PurchaseOrderRevision"
FOR EACH ROW
EXECUTE FUNCTION app.prevent_revision_payload_change();

CREATE OR REPLACE FUNCTION app.prevent_revision_item_change()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Purchase order revision items are immutable';
END;
$$;

CREATE TRIGGER "PurchaseOrderItem_immutable"
BEFORE UPDATE ON app."PurchaseOrderItem"
FOR EACH ROW
EXECUTE FUNCTION app.prevent_revision_item_change();

ALTER TABLE app."PurchaseOrder"
  ADD CONSTRAINT "PurchaseOrder_revision_positive" CHECK ("latestSourceRevision" >= 1);

ALTER TABLE app."OmsOrderLink"
  ADD CONSTRAINT "OmsOrderLink_revision_positive" CHECK ("lastSourceRevision" >= 1);
