import { useState } from "react";
import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getCachedSession } from "../lib/shop-cache.server";
import { canUseFeature } from "../lib/plan-limits";
import { createSupplier, updateSupplier, deleteSupplier } from "../lib/supplier.server";
import { SupplierList, type SupplierRow } from "../components/suppliers/SupplierList";
import { SupplierFormModal } from "../components/suppliers/SupplierFormModal";
import { SuppliersUpsellCard } from "../components/suppliers/SuppliersUpsellCard";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;
  const canManage = canUseFeature(plan, "purchaseOrders");

  // Gated before the query, not just in the rendered UI — a downgraded
  // shop's supplier PII (email/phone) must not round-trip in the loader
  // response even though the page itself only shows the upsell card.
  if (!canManage) {
    return { suppliers: [] as SupplierRow[], canManage };
  }

  const [suppliers, productCounts] = await Promise.all([
    prisma.supplier.findMany({ where: { shop }, orderBy: { name: "asc" } }),
    prisma.inventoryTracking.groupBy({
      by: ["supplierId"],
      where: { shop, supplierId: { not: null } },
      _count: { _all: true },
    }),
  ]);

  const countBySupplier = new Map(productCounts.map((c) => [c.supplierId as string, c._count._all]));

  const rows: SupplierRow[] = suppliers.map((s) => ({
    id: s.id,
    name: s.name,
    email: s.email,
    phone: s.phone,
    leadTimeDays: s.leadTimeDays,
    notes: s.notes,
    contactName: s.contactName,
    website: s.website,
    address1: s.address1,
    address2: s.address2,
    city: s.city,
    province: s.province,
    zip: s.zip,
    country: s.country,
    paymentTerms: s.paymentTerms,
    currency: s.currency,
    minOrderQuantity: s.minOrderQuantity,
    minOrderValue: s.minOrderValue,
    productCount: countBySupplier.get(s.id) ?? 0,
  }));

  return { suppliers: rows, canManage };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const storeSession = await getCachedSession(shop);
  const plan = storeSession?.plan ?? null;

  if (!canUseFeature(plan, "purchaseOrders")) {
    return { success: false as const, error: "Suppliers are an Enterprise plan feature." };
  }

  const form = await request.formData();
  const intent = form.get("intent") as string;

  const input = {
    name: (form.get("name") as string) ?? "",
    email: (form.get("email") as string) ?? "",
    phone: (form.get("phone") as string) ?? "",
    notes: (form.get("notes") as string) ?? "",
    leadTimeDays: (form.get("leadTimeDays") as string) ?? "",
    contactName: (form.get("contactName") as string) ?? "",
    website: (form.get("website") as string) ?? "",
    address1: (form.get("address1") as string) ?? "",
    address2: (form.get("address2") as string) ?? "",
    city: (form.get("city") as string) ?? "",
    province: (form.get("province") as string) ?? "",
    zip: (form.get("zip") as string) ?? "",
    country: (form.get("country") as string) ?? "",
    paymentTerms: (form.get("paymentTerms") as string) ?? "",
    currency: (form.get("currency") as string) ?? "",
    minOrderQuantity: (form.get("minOrderQuantity") as string) ?? "",
    minOrderValue: (form.get("minOrderValue") as string) ?? "",
  };

  if (intent === "create_supplier") {
    const result = await createSupplier(shop, input, plan);
    return { ...result, intent };
  }

  if (intent === "update_supplier") {
    const id = (form.get("id") as string) ?? "";
    const result = await updateSupplier(shop, id, input);
    return { ...result, intent };
  }

  if (intent === "delete_supplier") {
    const id = (form.get("id") as string) ?? "";
    const result = await deleteSupplier(shop, id);
    return { ...result, intent };
  }

  return { success: false as const, error: "Unknown action." };
};

export default function SuppliersPage() {
  const { suppliers, canManage } = useLoaderData<typeof loader>();
  const [editingSupplier, setEditingSupplier] = useState<SupplierRow | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);

  return (
    <s-page heading="Suppliers" sub-heading="Manage suppliers you reorder inventory from">
      {canManage && (
        // @ts-expect-error — suppressHydrationWarning is valid at runtime but missing from Button's generated JSX type
        <s-button slot="primary-action" variant="primary" onClick={() => setShowCreateModal(true)} suppressHydrationWarning>
          Add Supplier
        </s-button>
      )}

      {!canManage ? (
        <SuppliersUpsellCard />
      ) : (
        <s-section heading="All suppliers">
          <SupplierList suppliers={suppliers} onEdit={setEditingSupplier} />
        </s-section>
      )}

      {(showCreateModal || editingSupplier) && (
        <SupplierFormModal
          supplier={editingSupplier}
          onClose={() => { setShowCreateModal(false); setEditingSupplier(null); }}
        />
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
