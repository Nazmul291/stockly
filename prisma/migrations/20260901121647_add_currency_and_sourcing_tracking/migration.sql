-- AlterTable
ALTER TABLE "inventory_tracking" ADD COLUMN     "last_currency" VARCHAR(10),
ADD COLUMN     "last_order_type" VARCHAR(20),
ADD COLUMN     "last_platform_name" VARCHAR(100);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "currency" VARCHAR(10) DEFAULT 'USD';
