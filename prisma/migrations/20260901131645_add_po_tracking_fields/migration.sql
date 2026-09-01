-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "carrier" VARCHAR(100),
ADD COLUMN     "tracking_number" VARCHAR(100),
ADD COLUMN     "tracking_url" VARCHAR(2000);
