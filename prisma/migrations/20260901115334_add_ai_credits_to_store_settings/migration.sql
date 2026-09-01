-- AlterTable
ALTER TABLE "store_settings" ADD COLUMN     "ai_credits_balance" INTEGER NOT NULL DEFAULT 50,
ADD COLUMN     "ai_credits_used" INTEGER NOT NULL DEFAULT 0;
