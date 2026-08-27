import prisma from "../db.server";

// Saved delivery addresses for purchase orders that don't ship to one of the
// store's own Shopify locations — a 3PL, an overflow warehouse, a customer
// drop-ship.
//
// The flow this exists for: the merchant types an address once, and from then
// on the app offers it back ("deliver to Brooklyn 3PL again?") instead of
// making them retype it. lastUsedAt orders the suggestion, so the address
// they actually keep using floats to the top on its own.

export type ShippingLocationInput = {
  label: string;
  contactName?: string | null;
  phone?: string | null;
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  province?: string | null;
  zip?: string | null;
  country?: string | null;
};

export type SavedShippingLocation = ShippingLocationInput & { id: string; lastUsedAt: string | null };

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t.length ? t : null;
};

export async function listShippingLocations(shop: string): Promise<SavedShippingLocation[]> {
  const rows = await prisma.shippingLocation.findMany({
    where: { shop },
    // Nulls last so a never-used address doesn't outrank yesterday's.
    orderBy: [{ lastUsedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: 25,
  });
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    contactName: r.contactName,
    phone: r.phone,
    address1: r.address1,
    address2: r.address2,
    city: r.city,
    province: r.province,
    zip: r.zip,
    country: r.country,
    lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  }));
}

// The one to offer first. Null on a shop that has never saved an address,
// which is the signal to show a blank form instead of a suggestion.
export async function suggestedShippingLocation(shop: string): Promise<SavedShippingLocation | null> {
  const [first] = await listShippingLocations(shop);
  return first ?? null;
}

// Saves a newly-typed address for reuse. Matching on label keeps a merchant
// who retypes "Brooklyn 3PL" from accumulating duplicates of the same place.
export async function saveShippingLocation(shop: string, input: ShippingLocationInput): Promise<SavedShippingLocation> {
  const label = clean(input.label) ?? "Delivery address";
  const data = {
    label,
    contactName: clean(input.contactName),
    phone: clean(input.phone),
    address1: clean(input.address1),
    address2: clean(input.address2),
    city: clean(input.city),
    province: clean(input.province),
    zip: clean(input.zip),
    country: clean(input.country),
    lastUsedAt: new Date(),
  };

  const existing = await prisma.shippingLocation.findFirst({ where: { shop, label } });
  const row = existing
    ? await prisma.shippingLocation.update({ where: { id: existing.id }, data })
    : await prisma.shippingLocation.create({ data: { shop, ...data } });

  return { ...data, id: row.id, lastUsedAt: row.lastUsedAt?.toISOString() ?? null };
}

// Called when an existing saved address is reused, so the suggestion order
// reflects what the merchant actually ships to most recently.
export async function touchShippingLocation(shop: string, id: string): Promise<SavedShippingLocation | null> {
  const updated = await prisma.shippingLocation.updateMany({
    where: { id, shop },
    data: { lastUsedAt: new Date() },
  });
  if (updated.count === 0) return null;
  const row = await prisma.shippingLocation.findUnique({ where: { id } });
  if (!row) return null;
  return {
    id: row.id, label: row.label, contactName: row.contactName, phone: row.phone,
    address1: row.address1, address2: row.address2, city: row.city, province: row.province,
    zip: row.zip, country: row.country, lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

export async function deleteShippingLocation(shop: string, id: string): Promise<boolean> {
  const res = await prisma.shippingLocation.deleteMany({ where: { id, shop } });
  return res.count > 0;
}
