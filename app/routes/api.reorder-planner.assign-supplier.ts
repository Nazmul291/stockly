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
  const supplierId = (formData.get("supplierId") as string | null)?.trim() || null;
  const supplierUrlRaw = (formData.get("supplierUrl") as string | null) || (formData.get("platformUrl") as string | null);
  const supplierUrl = supplierUrlRaw?.trim() || null;
  const platformNameRaw = formData.get("platformName") as string | null;

  if (!variantIdsRaw) {
    return Response.json({ success: false, error: "variantIds is required" }, { status: 400 });
  }

  try {
    const variantIds: string[] = JSON.parse(String(variantIdsRaw));
    const bigIntVariantIds = variantIds.map((id) => BigInt(id));

    const cleanUrl = supplierUrl ? cleanPlatformUrl(supplierUrl).cleanUrl : null;
    const detected = cleanUrl ? cleanPlatformUrl(cleanUrl).detectedPlatform : (platformNameRaw?.trim() || null);

    await prisma.inventoryTracking.updateMany({
      where: {
        shop,
        variantId: { in: bigIntVariantIds },
      },
      data: {
        supplierId: supplierId || null,
        supplierUrl: cleanUrl || null,
        lastPlatformName: detected,
        lastOrderType: supplierId ? "direct" : cleanUrl ? "platform" : null,
      },
    });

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
