-- AlterTable
ALTER TABLE "store_settings" ADD COLUMN     "ai_daily_tokens_date" VARCHAR(10),
ADD COLUMN     "ai_daily_tokens_used" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "custom_ai_daily_token_limit" INTEGER;
