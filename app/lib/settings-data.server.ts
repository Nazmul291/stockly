import { getCachedSettings, getCachedSession, getCachedShopName, getCachedShopEmail } from "./shop-cache.server";
import { getShopLocations, type ShopLocation } from "./purchase-order.server";
import { unauthenticated } from "../shopify.server";
import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

export type LocationOption = {
  id: string;
  name: string;
  address?: {
    city?: string | null;
    province?: string | null;
    country?: string | null;
  } | null;
};

type SettingsValues = {
  autoHideEnabled: boolean;
  autoRepublishEnabled: boolean;
  lowStockThreshold: number;
  supplierConfirmDays: number;
  digestEnabled: boolean;
  digestFrequency: string;
  digestTimezone: string;
  digestHour: number;
  digestDayOfWeek: number;
  brandLogoUrl: string;
  brandColor: string;
  brandSenderName: string;
  supplierLeadTimeDays: number;
  forecastMode: string;
  safetyStockDays: number;
  // null = "use the low-stock threshold" (see forecast-mode.ts). Kept
  // nullable rather than pre-filled so a shop that never opens this page
  // still gets sane classic-mode behavior.
  minStockLevel: number | null;
  monitoringFilter: string;
  monitoringCollectionId: string;
  monitoringTags: string;
  locationMonitoringMode: string;
  monitoredLocationIds: string[];
  limitedEditionTag: string;
  deadStockThresholdDays: number;
  alertDeliveryMode: string;
  alertBatchHour: number;
  lowStockMuted: boolean;
  outOfStockMuted: boolean;
  restockMuted: boolean;
};

export type SettingsData = {
  shop: string;
  plan: string | null;
  // Cached from the Admin API (see shop-cache.server.ts) — null on a fetch
  // failure, never a fabricated placeholder. The "Sync now" action in
  // StoreInformationSection force-refreshes these ahead of their normal 24h
  // TTL when a merchant has just renamed their store or changed the owner
  // email in Shopify admin.
  storeName: string | null;
  storeEmail: string | null;
  locations: LocationOption[];
  settings: SettingsValues;
};

export async function loadSettingsData(shop: string, admin?: AdminApiContext): Promise<SettingsData> {
  const [settings, storeSession, storeName, storeEmail, locationsResult] = await Promise.all([
    getCachedSettings(shop),
    getCachedSession(shop),
    getCachedShopName(shop),
    getCachedShopEmail(shop),
    (async (): Promise<LocationOption[]> => {
      try {
        const adminClient = admin ?? (await unauthenticated.admin(shop)).admin;
        const shopLocs: ShopLocation[] = await getShopLocations(adminClient);
        return shopLocs.map((loc) => ({
          id: loc.id,
          name: loc.name,
          address: loc.address
            ? {
                city: loc.address.city,
                province: loc.address.province,
                country: loc.address.country,
              }
            : null,
        }));
      } catch (err) {
        console.warn(`[SettingsData] Failed to fetch shop locations for ${shop}:`, err instanceof Error ? err.message : err);
        return [];
      }
    })(),
  ]);

  return {
    shop,
    plan: storeSession?.plan ?? null,
    storeName,
    storeEmail,
    locations: locationsResult,
    settings: settings
      ? {
          autoHideEnabled: settings.autoHideEnabled,
          autoRepublishEnabled: settings.autoRepublishEnabled,
          lowStockThreshold: settings.lowStockThreshold,
          supplierConfirmDays: settings.supplierConfirmDays,
          digestEnabled: settings.digestEnabled,
          digestFrequency: settings.digestFrequency,
          digestTimezone: settings.digestTimezone ?? "UTC",
          digestHour: settings.digestHour ?? 8,
          digestDayOfWeek: settings.digestDayOfWeek ?? 1,
          brandLogoUrl: settings.brandLogoUrl ?? "",
          brandColor: settings.brandColor ?? "#4f46e5",
          brandSenderName: settings.brandSenderName ?? "",
          supplierLeadTimeDays: settings.supplierLeadTimeDays ?? 7,
          forecastMode: settings.forecastMode ?? "smart",
          safetyStockDays: settings.safetyStockDays ?? 0,
          minStockLevel: settings.minStockLevel ?? null,
          monitoringFilter: settings.monitoringFilter ?? "all",
          monitoringCollectionId: settings.monitoringCollectionId ?? "",
          monitoringTags: settings.monitoringTags ?? "",
          locationMonitoringMode: settings.locationMonitoringMode ?? "all",
          monitoredLocationIds: settings.monitoredLocationIds ?? [],
          limitedEditionTag: settings.limitedEditionTag ?? "limited-edition",
          deadStockThresholdDays: settings.deadStockThresholdDays ?? 60,
          alertDeliveryMode: settings.alertDeliveryMode ?? "daily",
          alertBatchHour: settings.alertBatchHour ?? 23,
          lowStockMuted: settings.lowStockMuted ?? false,
          outOfStockMuted: settings.outOfStockMuted ?? false,
          restockMuted: settings.restockMuted ?? false,
        }
      : {
          autoHideEnabled: false,
          autoRepublishEnabled: false,
          lowStockThreshold: 5,
          supplierConfirmDays: 7,
          digestEnabled: true,
          digestFrequency: "weekly",
          digestTimezone: "UTC",
          digestHour: 8,
          digestDayOfWeek: 1,
          brandLogoUrl: "",
          brandColor: "#4f46e5",
          brandSenderName: "",
          supplierLeadTimeDays: 7,
          forecastMode: "smart",
          safetyStockDays: 0,
          minStockLevel: null,
          monitoringFilter: "all",
          monitoringCollectionId: "",
          monitoringTags: "",
          locationMonitoringMode: "all",
          monitoredLocationIds: [],
          limitedEditionTag: "limited-edition",
          deadStockThresholdDays: 60,
          alertDeliveryMode: "daily",
          alertBatchHour: 23,
          lowStockMuted: false,
          outOfStockMuted: false,
          restockMuted: false,
        },
  };
}
