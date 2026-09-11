-- AlterTable
ALTER TABLE "purchase_order_line_items" ADD COLUMN     "allocated_landed_cost" DOUBLE PRECISION,
ADD COLUMN     "landed_unit_cost" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "customs_duty" DOUBLE PRECISION,
ADD COLUMN     "landed_cost_allocation" VARCHAR(20) DEFAULT 'value',
ADD COLUMN     "other_fees" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "min_order_quantity" INTEGER,
ADD COLUMN     "min_order_value" DOUBLE PRECISION;
