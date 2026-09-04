-- CreateEnum
CREATE TYPE "PromotionalStatus" AS ENUM ('SUBSCRIBED', 'UNSUBSCRIBED');

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "token_expiry_warning_1d_sent_at" TIMESTAMPTZ,
ADD COLUMN     "token_expiry_warning_7d_sent_at" TIMESTAMPTZ,
ALTER COLUMN "accessToken" DROP NOT NULL;

-- CreateTable
CREATE TABLE "promotional_leads" (
    "id" UUID NOT NULL,
    "shop" VARCHAR(255) NOT NULL,
    "store_name" VARCHAR(255),
    "owner_email" VARCHAR(255) NOT NULL,
    "status" "PromotionalStatus" NOT NULL DEFAULT 'SUBSCRIBED',
    "promotional_duration_days" INTEGER NOT NULL DEFAULT 14,
    "promotional_granted_at" TIMESTAMPTZ,
    "promotional_ends_at" TIMESTAMPTZ,
    "unsubscribed_at" TIMESTAMPTZ,
    "promo_expiry_reminder_sent_at" TIMESTAMPTZ,
    "promo_followup_sent_at" TIMESTAMPTZ,
    "webhooks_revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "promotional_leads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "promotional_leads_shop_key" ON "promotional_leads"("shop");

-- CreateIndex
CREATE INDEX "promotional_leads_status_idx" ON "promotional_leads"("status");

-- CreateIndex
CREATE INDEX "promotional_leads_promotional_ends_at_idx" ON "promotional_leads"("promotional_ends_at");

-- CreateIndex
CREATE INDEX "promotional_leads_promo_expiry_reminder_sent_at_idx" ON "promotional_leads"("promo_expiry_reminder_sent_at");

-- CreateIndex
CREATE INDEX "promotional_leads_promo_followup_sent_at_idx" ON "promotional_leads"("promo_followup_sent_at");
