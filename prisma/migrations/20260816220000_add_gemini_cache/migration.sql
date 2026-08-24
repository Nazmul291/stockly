-- AlterTable
ALTER TABLE "chat_conversations" ADD COLUMN     "ai_disabled_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "gemini_cache" (
    "id" UUID NOT NULL,
    "cache_name" VARCHAR(200) NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "knowledge_hash" VARCHAR(64) NOT NULL,
    "token_count" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gemini_cache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gemini_cache_expires_at_idx" ON "gemini_cache"("expires_at");

-- Any conversation a human has already replied in should stay human-handled
-- after this ships, rather than the bot suddenly resuming in an old thread.
UPDATE "chat_conversations" c
SET "ai_disabled_at" = NOW()
WHERE EXISTS (
  SELECT 1 FROM "chat_messages" m
  WHERE m."conversationId" = c."id" AND m."sender" = 'ADMIN'
);
