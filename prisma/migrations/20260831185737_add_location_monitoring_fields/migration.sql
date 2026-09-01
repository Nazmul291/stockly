-- AlterTable
ALTER TABLE "store_settings" ADD COLUMN     "location_monitoring_mode" VARCHAR(20) NOT NULL DEFAULT 'all',
ADD COLUMN     "monitored_location_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
