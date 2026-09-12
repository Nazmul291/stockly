-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "claim_resolution" JSONB DEFAULT '{}';
