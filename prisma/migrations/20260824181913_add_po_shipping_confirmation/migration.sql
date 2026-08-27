-- AlterEnum
ALTER TYPE "PurchaseOrderStatus" ADD VALUE 'confirmed';

-- AlterTable
ALTER TABLE "purchase_order_line_items" ADD COLUMN     "image_url" VARCHAR(1000);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "confirmed_at" TIMESTAMPTZ,
ADD COLUMN     "discount_amount" DOUBLE PRECISION,
ADD COLUMN     "expected_delivery_at" TIMESTAMPTZ,
ADD COLUMN     "ship_to_address1" VARCHAR(255),
ADD COLUMN     "ship_to_address2" VARCHAR(255),
ADD COLUMN     "ship_to_city" VARCHAR(255),
ADD COLUMN     "ship_to_contact_name" VARCHAR(255),
ADD COLUMN     "ship_to_country" VARCHAR(255),
ADD COLUMN     "ship_to_location_id" VARCHAR(50),
ADD COLUMN     "ship_to_name" VARCHAR(255),
ADD COLUMN     "ship_to_phone" VARCHAR(30),
ADD COLUMN     "ship_to_province" VARCHAR(255),
ADD COLUMN     "ship_to_zip" VARCHAR(30),
ADD COLUMN     "shipping_cost" DOUBLE PRECISION,
ADD COLUMN     "tax_amount" DOUBLE PRECISION,
ADD COLUMN     "tax_rate" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "shipping_locations" (
    "id" UUID NOT NULL,
    "shop" TEXT NOT NULL,
    "label" VARCHAR(255) NOT NULL,
    "contact_name" VARCHAR(255),
    "phone" VARCHAR(30),
    "address1" VARCHAR(255),
    "address2" VARCHAR(255),
    "city" VARCHAR(255),
    "province" VARCHAR(255),
    "zip" VARCHAR(30),
    "country" VARCHAR(255),
    "last_used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shipping_locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shipping_locations_shop_idx" ON "shipping_locations"("shop");

-- CreateIndex
CREATE INDEX "shipping_locations_shop_last_used_at_idx" ON "shipping_locations"("shop", "last_used_at");

-- AddForeignKey
ALTER TABLE "shipping_locations" ADD CONSTRAINT "shipping_locations_shop_fkey" FOREIGN KEY ("shop") REFERENCES "Session"("shop") ON DELETE CASCADE ON UPDATE CASCADE;
