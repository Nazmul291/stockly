-- AlterTable
ALTER TABLE "inventory_transfer_line_items" ADD COLUMN     "quantity_damaged" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_defective" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_missing" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_rejected" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_wrong_item" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rejection_note" VARCHAR(2000);

-- AlterTable
ALTER TABLE "purchase_order_line_items" ADD COLUMN     "quantity_damaged" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_defective" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_missing" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_rejected" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "quantity_wrong_item" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rejection_note" VARCHAR(2000);
