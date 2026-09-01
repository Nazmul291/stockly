-- DropForeignKey
ALTER TABLE "purchase_orders" DROP CONSTRAINT "purchase_orders_supplier_id_fkey";

-- AlterTable
ALTER TABLE "inventory_tracking" ADD COLUMN     "supplier_url" VARCHAR(2000);

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "order_type" VARCHAR(20) NOT NULL DEFAULT 'direct',
ADD COLUMN     "platform_name" VARCHAR(100),
ADD COLUMN     "platform_order_id" VARCHAR(100),
ADD COLUMN     "platform_url" VARCHAR(2000),
ALTER COLUMN "supplier_id" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
