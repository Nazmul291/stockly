-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "confirm_code_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "confirm_code_expires_at" TIMESTAMPTZ,
ADD COLUMN     "confirm_code_hash" VARCHAR(128),
ADD COLUMN     "confirmation_expires_at" TIMESTAMPTZ,
ADD COLUMN     "confirmed_by_email" VARCHAR(255);

-- AlterTable
ALTER TABLE "store_settings" ADD COLUMN     "supplier_confirm_days" INTEGER NOT NULL DEFAULT 7;
