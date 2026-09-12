-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "receipt_history" JSONB DEFAULT '[]';
