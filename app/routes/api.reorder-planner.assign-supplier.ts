import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { cleanPlatformUrl } from "../lib/platform-orders";
import { invalidateShopCache } from "../lib/shop-cache.server";
import { publishEvent } from "../lib/broadcast.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const formData = await request.formData();
  const variantIdsRaw = formData.get("variantIds");
  const supplierId = formData.get("supplierId") as string | null;
  const orderType = (formData.get("orderType") as string | null) || "direct";
  const platformUrl = (formData.get("platformUrl") as string | null)?.trim() || null;
  const platformName = (formData.get("platformName") as string | null)?.trim() || null;

  if (!variantIdsRaw) {
    return Response.json({ success: false, error: "variantIds is required" }, { status: 400 });
  }

  try {
    const variantIds: string[] = JSON.parse(String(variantIdsRaw));
    const bigIntVariantIds = variantIds.map((id) => BigInt(id));

    if (orderType === "platform") {
      const detected = platformUrl ? cleanPlatformUrl(platformUrl).detectedPlatform : (platformName || "Platform");
      await prisma.inventoryTracking.updateMany({
        where: {
          shop,
          variantId: { in: bigIntVariantIds },
        },
        data: {
          supplierId: null,
          supplierUrl: platformUrl || null,
          lastPlatformName: detected,
          lastOrderType: "platform",
        },
      });
    } else if (supplierId) {
      await prisma.inventoryTracking.updateMany({
        where: {
          shop,
          variantId: { in: bigIntVariantIds },
        },
        data: {
          supplierId,
          supplierUrl: null,
          lastPlatformName: null,
          lastOrderType: "direct",
        },
      });
    }

    await invalidateShopCache(shop);
    await publishEvent(shop, ["products", "product-detail", "dashboard", "purchase-orders"]);

    return Response.json({ success: true });
  } catch (error) {
    console.error("Failed to assign supplier:", error);
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Failed to assign supplier" },
      { status: 500 },
    );
  }
};
