-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "app";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "simulator";

-- CreateEnum
CREATE TYPE "app"."MembershipRole" AS ENUM ('OPERATOR', 'APPROVER', 'ADMIN');

-- CreateEnum
CREATE TYPE "app"."IntegrationKind" AS ENUM ('MARKETPLACE', 'OMS');

-- CreateEnum
CREATE TYPE "app"."IntegrationProvider" AS ENUM ('BLINKIT', 'AMAZON', 'MOCK_OMS');

-- CreateEnum
CREATE TYPE "app"."IntegrationMode" AS ENUM ('SHADOW', 'ACTIVE', 'PAUSED');

-- CreateEnum
CREATE TYPE "app"."IntegrationHealth" AS ENUM ('UNKNOWN', 'HEALTHY', 'DEGRADED', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "app"."PoStatus" AS ENUM ('DISCOVERED', 'VALIDATING', 'NEEDS_APPROVAL', 'READY_TO_SYNC', 'SYNCING', 'SYNCED', 'RECONCILED', 'RETRY_PENDING', 'UNKNOWN_OUTCOME', 'MANUAL_REVIEW', 'CANCELLED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "app"."MarketplacePoStatus" AS ENUM ('OPEN', 'CONFIRMED', 'AMENDED', 'CANCELLED', 'CLOSED');

-- CreateEnum
CREATE TYPE "app"."MappingStatus" AS ENUM ('APPROVED', 'PENDING', 'AMBIGUOUS', 'REJECTED');

-- CreateEnum
CREATE TYPE "app"."ExceptionType" AS ENUM ('UNKNOWN_SKU', 'AMBIGUOUS_MAPPING', 'MISSING_WAREHOUSE_MAPPING', 'INVALID_QUANTITY', 'MONETARY_MISMATCH', 'UNSUPPORTED_CURRENCY', 'INVALID_DELIVERY_DATE', 'UNSUPPORTED_MARKETPLACE_STATUS', 'CONFLICTING_REVISION', 'DUPLICATE_REFERENCE', 'UNSUPPORTED_CHANGE', 'APPROVAL_REQUIRED', 'APPROVAL_INVALIDATED', 'UNKNOWN_OUTCOME', 'SYNC_FAILED', 'AUTH_EXPIRED', 'RATE_LIMITED', 'INVALID_RESPONSE', 'PAYLOAD_MISMATCH');

-- CreateEnum
CREATE TYPE "app"."ExceptionSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "app"."ExceptionStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "app"."ApprovalOperation" AS ENUM ('CREATE_ORDER', 'AMEND_ORDER', 'CANCEL_ORDER', 'MAP_SKU');

-- CreateEnum
CREATE TYPE "app"."ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'INVALIDATED');

-- CreateEnum
CREATE TYPE "app"."AttemptOperation" AS ENUM ('CREATE', 'AMEND', 'CANCEL', 'LOOKUP');

-- CreateEnum
CREATE TYPE "app"."AttemptStatus" AS ENUM ('PENDING', 'IN_FLIGHT', 'SUCCEEDED', 'FAILED', 'UNKNOWN_OUTCOME');

-- CreateEnum
CREATE TYPE "app"."SyncTrigger" AS ENUM ('MANUAL', 'SCHEDULED');

-- CreateEnum
CREATE TYPE "app"."SyncRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED', 'INCOMPLETE');

-- CreateEnum
CREATE TYPE "app"."ReconciliationStatus" AS ENUM ('RUNNING', 'COMPLETE', 'INCOMPLETE', 'FAILED');

-- CreateEnum
CREATE TYPE "app"."IssueType" AS ENUM ('MISSING_OMS_ORDER', 'DUPLICATE_OMS_ORDER', 'QUANTITY_MISMATCH', 'SKU_MISMATCH', 'WAREHOUSE_MISMATCH', 'PRICE_MISMATCH', 'STALE_REVISION', 'CANCELLED_STILL_ACTIVE', 'UNEXPECTED_OMS_ORDER');

-- CreateEnum
CREATE TYPE "app"."IssueStatus" AS ENUM ('OPEN', 'REPAIRED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "app"."OutboxStatus" AS ENUM ('PENDING', 'PUBLISHED', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "app"."ActorType" AS ENUM ('SYSTEM', 'USER');

-- CreateTable
CREATE TABLE "app"."Brand" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "approvalThresholdPaise" INTEGER NOT NULL,
    "requireApprovalForAmendment" BOOLEAN NOT NULL DEFAULT true,
    "requireApprovalForCancellation" BOOLEAN NOT NULL DEFAULT true,
    "autoSyncEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Brand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."BrandMembership" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "app"."MembershipRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."Integration" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "kind" "app"."IntegrationKind" NOT NULL,
    "provider" "app"."IntegrationProvider" NOT NULL,
    "name" TEXT NOT NULL,
    "mode" "app"."IntegrationMode" NOT NULL DEFAULT 'ACTIVE',
    "baseUrl" TEXT NOT NULL,
    "credentialToken" TEXT NOT NULL,
    "health" "app"."IntegrationHealth" NOT NULL DEFAULT 'UNKNOWN',
    "lastHealthAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Integration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."PurchaseOrder" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "externalPoId" TEXT NOT NULL,
    "externalReference" TEXT NOT NULL,
    "status" "app"."PoStatus" NOT NULL DEFAULT 'DISCOVERED',
    "marketplaceStatus" "app"."MarketplacePoStatus" NOT NULL,
    "currency" TEXT NOT NULL,
    "latestSourceRevision" INTEGER NOT NULL,
    "currentRevisionId" TEXT,
    "subtotalPaise" INTEGER NOT NULL,
    "taxPaise" INTEGER NOT NULL,
    "grandTotalPaise" INTEGER NOT NULL,
    "warehouseExternalId" TEXT NOT NULL,
    "orderDate" TIMESTAMP(3) NOT NULL,
    "deliveryDate" TIMESTAMP(3),
    "holdReason" TEXT,
    "hasPendingRevision" BOOLEAN NOT NULL DEFAULT false,
    "validatedRevisionId" TEXT,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "syncedAt" TIMESTAMP(3),
    "reconciledAt" TIMESTAMP(3),
    "lockToken" TEXT,
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."PurchaseOrderRevision" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "sourceRevision" INTEGER NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "rawPayload" JSONB NOT NULL,
    "normalizedPayload" JSONB NOT NULL,
    "marketplaceStatus" "app"."MarketplacePoStatus" NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "taxPaise" INTEGER NOT NULL,
    "grandTotalPaise" INTEGER NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "PurchaseOrderRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."PurchaseOrderItem" (
    "id" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "marketplaceSku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPricePaise" INTEGER NOT NULL,
    "lineTotalPaise" INTEGER NOT NULL,

    CONSTRAINT "PurchaseOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."SkuMapping" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "marketplaceSku" TEXT NOT NULL,
    "omsProductId" TEXT NOT NULL,
    "omsSku" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "status" "app"."MappingStatus" NOT NULL DEFAULT 'APPROVED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SkuMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."WarehouseMapping" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "marketplaceWarehouseId" TEXT NOT NULL,
    "omsWarehouseId" TEXT NOT NULL,
    "warehouseName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WarehouseMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."OmsOrderLink" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "omsOrderId" TEXT NOT NULL,
    "externalReference" TEXT NOT NULL,
    "lastSourceRevision" INTEGER NOT NULL,
    "omsStatus" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OmsOrderLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."SyncRun" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "trigger" "app"."SyncTrigger" NOT NULL,
    "status" "app"."SyncRunStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "watermarkBefore" TIMESTAMP(3),
    "watermarkAfter" TIMESTAMP(3),
    "pagesRead" INTEGER NOT NULL DEFAULT 0,
    "posSeen" INTEGER NOT NULL DEFAULT 0,
    "posIngested" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "conflicts" INTEGER NOT NULL DEFAULT 0,
    "staleIgnored" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "SyncRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."SyncCheckpoint" (
    "id" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "watermark" TIMESTAMP(3) NOT NULL,
    "lastSuccessfulRunId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncCheckpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."ProcessingAttempt" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "operation" "app"."AttemptOperation" NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "status" "app"."AttemptStatus" NOT NULL,
    "requestPayload" JSONB NOT NULL,
    "responsePayload" JSONB,
    "error" TEXT,
    "correlationId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ProcessingAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."Exception" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "purchaseOrderId" TEXT,
    "revisionId" TEXT,
    "type" "app"."ExceptionType" NOT NULL,
    "severity" "app"."ExceptionSeverity" NOT NULL,
    "status" "app"."ExceptionStatus" NOT NULL DEFAULT 'OPEN',
    "message" TEXT NOT NULL,
    "expected" JSONB,
    "actual" JSONB,
    "operatorNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "Exception_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."Approval" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "sourceRevision" INTEGER NOT NULL,
    "operation" "app"."ApprovalOperation" NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "status" "app"."ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,

    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."ReconciliationRun" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "integrationId" TEXT NOT NULL,
    "status" "app"."ReconciliationStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "posScanned" INTEGER NOT NULL DEFAULT 0,
    "omsScanned" INTEGER NOT NULL DEFAULT 0,
    "issueCount" INTEGER NOT NULL DEFAULT 0,
    "repairsEnqueued" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "correlationId" TEXT NOT NULL,

    CONSTRAINT "ReconciliationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."ReconciliationIssue" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "purchaseOrderId" TEXT,
    "type" "app"."IssueType" NOT NULL,
    "severity" "app"."ExceptionSeverity" NOT NULL,
    "expected" JSONB NOT NULL,
    "actual" JSONB NOT NULL,
    "suggestedResolution" TEXT NOT NULL,
    "status" "app"."IssueStatus" NOT NULL DEFAULT 'OPEN',
    "evidence" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReconciliationIssue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."AuditEvent" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "actorType" "app"."ActorType" NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "correlationId" TEXT NOT NULL,
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."OutboxEvent" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "app"."OutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMP(3),
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "correlationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app"."ManualRecovery" (
    "id" TEXT NOT NULL,
    "brandId" TEXT,
    "purchaseOrderId" TEXT,
    "queueName" TEXT NOT NULL,
    "jobId" TEXT,
    "payload" JSONB NOT NULL,
    "error" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManualRecovery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimPurchaseOrder" (
    "id" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "sourceRevision" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "warehouseExternalId" TEXT NOT NULL,
    "orderDate" TIMESTAMP(3) NOT NULL,
    "deliveryDate" TIMESTAMP(3),
    "subtotalPaise" INTEGER NOT NULL,
    "taxPaise" INTEGER NOT NULL,
    "grandTotalPaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SimPurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimPurchaseOrderItem" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPricePaise" INTEGER NOT NULL,
    "lineTotalPaise" INTEGER NOT NULL,

    CONSTRAINT "SimPurchaseOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimProduct" (
    "id" TEXT NOT NULL,
    "omsProductId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unitPricePaise" INTEGER NOT NULL,

    CONSTRAINT "SimProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimWarehouse" (
    "id" TEXT NOT NULL,
    "omsWarehouseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "SimWarehouse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimOrder" (
    "id" TEXT NOT NULL,
    "omsOrderId" TEXT NOT NULL,
    "externalReference" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "subtotalPaise" INTEGER NOT NULL,
    "taxPaise" INTEGER NOT NULL,
    "grandTotalPaise" INTEGER NOT NULL,
    "sourceRevision" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SimOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "lineNumber" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPricePaise" INTEGER NOT NULL,
    "lineTotalPaise" INTEGER NOT NULL,

    CONSTRAINT "SimOrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimIdempotencyKey" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "responseCode" INTEGER NOT NULL,
    "responseBody" JSONB NOT NULL,
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SimIdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "simulator"."SimFault" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "fault" TEXT NOT NULL,
    "remaining" INTEGER NOT NULL,
    "retryAfterSeconds" INTEGER NOT NULL DEFAULT 2,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SimFault_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Brand_slug_key" ON "app"."Brand"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "app"."User"("email");

-- CreateIndex
CREATE INDEX "BrandMembership_userId_idx" ON "app"."BrandMembership"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "BrandMembership_brandId_userId_key" ON "app"."BrandMembership"("brandId", "userId");

-- CreateIndex
CREATE INDEX "Integration_brandId_kind_idx" ON "app"."Integration"("brandId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Integration_brandId_provider_kind_key" ON "app"."Integration"("brandId", "provider", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_currentRevisionId_key" ON "app"."PurchaseOrder"("currentRevisionId");

-- CreateIndex
CREATE INDEX "PurchaseOrder_brandId_status_idx" ON "app"."PurchaseOrder"("brandId", "status");

-- CreateIndex
CREATE INDEX "PurchaseOrder_brandId_updatedAt_idx" ON "app"."PurchaseOrder"("brandId", "updatedAt");

-- CreateIndex
CREATE INDEX "PurchaseOrder_integrationId_updatedAt_idx" ON "app"."PurchaseOrder"("integrationId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_integrationId_externalPoId_key" ON "app"."PurchaseOrder"("integrationId", "externalPoId");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_brandId_externalReference_key" ON "app"."PurchaseOrder"("brandId", "externalReference");

-- CreateIndex
CREATE INDEX "PurchaseOrderRevision_purchaseOrderId_receivedAt_idx" ON "app"."PurchaseOrderRevision"("purchaseOrderId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrderRevision_purchaseOrderId_sourceRevision_key" ON "app"."PurchaseOrderRevision"("purchaseOrderId", "sourceRevision");

-- CreateIndex
CREATE INDEX "PurchaseOrderItem_marketplaceSku_idx" ON "app"."PurchaseOrderItem"("marketplaceSku");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrderItem_revisionId_lineNumber_key" ON "app"."PurchaseOrderItem"("revisionId", "lineNumber");

-- CreateIndex
CREATE INDEX "SkuMapping_brandId_omsSku_idx" ON "app"."SkuMapping"("brandId", "omsSku");

-- CreateIndex
CREATE UNIQUE INDEX "SkuMapping_brandId_marketplaceSku_key" ON "app"."SkuMapping"("brandId", "marketplaceSku");

-- CreateIndex
CREATE UNIQUE INDEX "WarehouseMapping_brandId_marketplaceWarehouseId_key" ON "app"."WarehouseMapping"("brandId", "marketplaceWarehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "OmsOrderLink_purchaseOrderId_key" ON "app"."OmsOrderLink"("purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "OmsOrderLink_integrationId_omsOrderId_key" ON "app"."OmsOrderLink"("integrationId", "omsOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "OmsOrderLink_brandId_externalReference_key" ON "app"."OmsOrderLink"("brandId", "externalReference");

-- CreateIndex
CREATE INDEX "SyncRun_integrationId_startedAt_idx" ON "app"."SyncRun"("integrationId", "startedAt");

-- CreateIndex
CREATE INDEX "SyncRun_brandId_startedAt_idx" ON "app"."SyncRun"("brandId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SyncCheckpoint_integrationId_key" ON "app"."SyncCheckpoint"("integrationId");

-- CreateIndex
CREATE INDEX "ProcessingAttempt_purchaseOrderId_startedAt_idx" ON "app"."ProcessingAttempt"("purchaseOrderId", "startedAt");

-- CreateIndex
CREATE INDEX "ProcessingAttempt_status_startedAt_idx" ON "app"."ProcessingAttempt"("status", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProcessingAttempt_idempotencyKey_attemptNumber_key" ON "app"."ProcessingAttempt"("idempotencyKey", "attemptNumber");

-- CreateIndex
CREATE INDEX "Exception_brandId_status_createdAt_idx" ON "app"."Exception"("brandId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Exception_purchaseOrderId_idx" ON "app"."Exception"("purchaseOrderId");

-- CreateIndex
CREATE INDEX "Approval_brandId_status_idx" ON "app"."Approval"("brandId", "status");

-- CreateIndex
CREATE INDEX "Approval_purchaseOrderId_status_idx" ON "app"."Approval"("purchaseOrderId", "status");

-- CreateIndex
CREATE INDEX "ReconciliationRun_brandId_startedAt_idx" ON "app"."ReconciliationRun"("brandId", "startedAt");

-- CreateIndex
CREATE INDEX "ReconciliationIssue_runId_idx" ON "app"."ReconciliationIssue"("runId");

-- CreateIndex
CREATE INDEX "ReconciliationIssue_brandId_status_idx" ON "app"."ReconciliationIssue"("brandId", "status");

-- CreateIndex
CREATE INDEX "AuditEvent_brandId_createdAt_idx" ON "app"."AuditEvent"("brandId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_entityType_entityId_idx" ON "app"."AuditEvent"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "AuditEvent_correlationId_idx" ON "app"."AuditEvent"("correlationId");

-- CreateIndex
CREATE INDEX "OutboxEvent_status_availableAt_idx" ON "app"."OutboxEvent"("status", "availableAt");

-- CreateIndex
CREATE INDEX "OutboxEvent_brandId_createdAt_idx" ON "app"."OutboxEvent"("brandId", "createdAt");

-- CreateIndex
CREATE INDEX "ManualRecovery_brandId_createdAt_idx" ON "app"."ManualRecovery"("brandId", "createdAt");

-- CreateIndex
CREATE INDEX "ManualRecovery_purchaseOrderId_idx" ON "app"."ManualRecovery"("purchaseOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "SimPurchaseOrder_externalId_key" ON "simulator"."SimPurchaseOrder"("externalId");

-- CreateIndex
CREATE INDEX "SimPurchaseOrder_updatedAt_id_idx" ON "simulator"."SimPurchaseOrder"("updatedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SimPurchaseOrderItem_purchaseOrderId_lineNumber_key" ON "simulator"."SimPurchaseOrderItem"("purchaseOrderId", "lineNumber");

-- CreateIndex
CREATE UNIQUE INDEX "SimProduct_omsProductId_key" ON "simulator"."SimProduct"("omsProductId");

-- CreateIndex
CREATE UNIQUE INDEX "SimProduct_sku_key" ON "simulator"."SimProduct"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "SimWarehouse_omsWarehouseId_key" ON "simulator"."SimWarehouse"("omsWarehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "SimOrder_omsOrderId_key" ON "simulator"."SimOrder"("omsOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "SimOrder_externalReference_key" ON "simulator"."SimOrder"("externalReference");

-- CreateIndex
CREATE INDEX "SimOrder_updatedAt_id_idx" ON "simulator"."SimOrder"("updatedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "SimOrderItem_orderId_lineNumber_key" ON "simulator"."SimOrderItem"("orderId", "lineNumber");

-- CreateIndex
CREATE UNIQUE INDEX "SimIdempotencyKey_key_key" ON "simulator"."SimIdempotencyKey"("key");

-- CreateIndex
CREATE INDEX "SimFault_target_operation_remaining_idx" ON "simulator"."SimFault"("target", "operation", "remaining");

-- AddForeignKey
ALTER TABLE "app"."BrandMembership" ADD CONSTRAINT "BrandMembership_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."BrandMembership" ADD CONSTRAINT "BrandMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "app"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."Integration" ADD CONSTRAINT "Integration_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "app"."Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_currentRevisionId_fkey" FOREIGN KEY ("currentRevisionId") REFERENCES "app"."PurchaseOrderRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."PurchaseOrderRevision" ADD CONSTRAINT "PurchaseOrderRevision_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "app"."PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."PurchaseOrderItem" ADD CONSTRAINT "PurchaseOrderItem_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "app"."PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."SkuMapping" ADD CONSTRAINT "SkuMapping_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."WarehouseMapping" ADD CONSTRAINT "WarehouseMapping_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."OmsOrderLink" ADD CONSTRAINT "OmsOrderLink_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "app"."PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."OmsOrderLink" ADD CONSTRAINT "OmsOrderLink_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "app"."Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."SyncRun" ADD CONSTRAINT "SyncRun_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "app"."Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."SyncCheckpoint" ADD CONSTRAINT "SyncCheckpoint_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "app"."Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ProcessingAttempt" ADD CONSTRAINT "ProcessingAttempt_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "app"."PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ProcessingAttempt" ADD CONSTRAINT "ProcessingAttempt_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "app"."PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."Exception" ADD CONSTRAINT "Exception_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."Exception" ADD CONSTRAINT "Exception_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "app"."PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."Approval" ADD CONSTRAINT "Approval_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."Approval" ADD CONSTRAINT "Approval_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "app"."PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."Approval" ADD CONSTRAINT "Approval_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "app"."PurchaseOrderRevision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."Approval" ADD CONSTRAINT "Approval_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "app"."User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ReconciliationRun" ADD CONSTRAINT "ReconciliationRun_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ReconciliationRun" ADD CONSTRAINT "ReconciliationRun_integrationId_fkey" FOREIGN KEY ("integrationId") REFERENCES "app"."Integration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ReconciliationIssue" ADD CONSTRAINT "ReconciliationIssue_runId_fkey" FOREIGN KEY ("runId") REFERENCES "app"."ReconciliationRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."ReconciliationIssue" ADD CONSTRAINT "ReconciliationIssue_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "app"."PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app"."AuditEvent" ADD CONSTRAINT "AuditEvent_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "app"."Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulator"."SimPurchaseOrderItem" ADD CONSTRAINT "SimPurchaseOrderItem_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "simulator"."SimPurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "simulator"."SimOrderItem" ADD CONSTRAINT "SimOrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "simulator"."SimOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
