import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { extensionCorsPreflight, extensionJSON } from "../lib/extension-cors.server";
import { getStockoutRisks } from "../lib/sidekick/sidekick-resolver.server";
import prisma from "../db.server";

export const loader = ({ request }: LoaderFunctionArgs) => {
  if (request.method === "OPTIONS") return extensionCorsPreflight();
  return extensionJSON(request, async ({ shop }) => {
    const url = new URL(request.url);
    const queryType = url.searchParams.get("type") || "stockout_risks";

    console.log(`\n========================================`);
    console.log(`📊 [STOCKLY-SIDEKICK-DATA] Query: ${queryType} from shop: ${shop}`);
    console.log(`========================================\n`);

    if (queryType === "stockout_risks") {
      const daysAhead = Number(url.searchParams.get("daysAhead")) || 14;
      const risks = await getStockoutRisks(shop, daysAhead);
      return { success: true, risks };
    }

    if (queryType === "suppliers") {
      const suppliers = await prisma.supplier.findMany({
        where: { shop },
        select: {
          id: true,
          name: true,
          leadTimeDays: true,
          email: true,
          _count: { select: { purchaseOrders: true } },
        },
        orderBy: { name: "asc" },
      });
      return { success: true, suppliers };
    }

    return { success: false, error: `Unknown query type: ${queryType}` };
  });
};

export const action = ({ request }: ActionFunctionArgs) => {
  return extensionJSON(request, async ({ shop }) => {
    const body = (await request.json().catch(() => ({}))) as { type?: string; daysAhead?: number };
    const queryType = body.type || "stockout_risks";

    if (queryType === "stockout_risks") {
      const risks = await getStockoutRisks(shop, body.daysAhead || 14);
      return { success: true, risks };
    }

    return { success: false, error: `Unknown query type: ${queryType}` };
  });
};
