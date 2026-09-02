-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('draft', 'in_transit', 'partially_received', 'completed', 'cancelled');

-- CreateTable
CREATE TABLE "inventory_transfers" (
    "id" UUID NOT NULL,
    "shop" TEXT NOT NULL,
    "transfer_number" VARCHAR(50) NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'draft',
    "transfer_type" VARCHAR(50) NOT NULL DEFAULT 'product_based',
    "origin_location_id" VARCHAR(50) NOT NULL,
    "origin_location_name" VARCHAR(200) NOT NULL,
    "destination_location_id" VARCHAR(50) NOT NULL,
    "destination_location_name" VARCHAR(200) NOT NULL,
    "carrier" VARCHAR(100),
    "tracking_number" VARCHAR(255),
    "tracking_url" VARCHAR(1000),
    "expected_arrival_at" TIMESTAMPTZ,
    "shipped_at" TIMESTAMPTZ,
    "received_at" TIMESTAMPTZ,
    "note" VARCHAR(5000),
    "reference_number" VARCHAR(255),
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "inventory_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_transfer_line_items" (
    "id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "product_id" BIGINT NOT NULL,
    "variant_id" BIGINT NOT NULL,
    "product_title" VARCHAR(500),
    "variant_title" VARCHAR(500),
    "sku" VARCHAR(255),
    "image_url" VARCHAR(1000),
    "order_id" VARCHAR(100),
    "order_name" VARCHAR(100),
    "customer_name" VARCHAR(255),
    "quantity_transfer" INTEGER NOT NULL,
    "quantity_received" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_transfer_line_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inventory_transfers_shop_idx" ON "inventory_transfers"("shop");

-- CreateIndex
CREATE INDEX "inventory_transfers_shop_status_idx" ON "inventory_transfers"("shop", "status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_transfers_shop_transfer_number_key" ON "inventory_transfers"("shop", "transfer_number");

-- CreateIndex
CREATE INDEX "inventory_transfer_line_items_transfer_id_idx" ON "inventory_transfer_line_items"("transfer_id");

-- CreateIndex
CREATE INDEX "inventory_transfer_line_items_transfer_id_variant_id_idx" ON "inventory_transfer_line_items"("transfer_id", "variant_id");

-- AddForeignKey
ALTER TABLE "inventory_transfers" ADD CONSTRAINT "inventory_transfers_shop_fkey" FOREIGN KEY ("shop") REFERENCES "Session"("shop") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_transfer_line_items" ADD CONSTRAINT "inventory_transfer_line_items_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "inventory_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
