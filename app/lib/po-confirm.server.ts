import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import prisma from "../db.server";

// Supplier-facing order confirmation.
//
// Two credentials, because one isn't enough. The link carries an HMAC over
// the order id — unforgeable, so nobody can guess their way in. But a link is
// a bearer token: purchase order emails get forwarded internally, land in
// shared orders@ inboxes and pass through gateways that log URLs, so holding
// the link cannot be sufficient proof on its own.
//
// So confirming is two steps: open the link, then enter a code emailed to the
// supplier's address on file. That binds the action to control of *that
// mailbox*, which is the thing a forwarded URL doesn't grant. It's also
// exactly the shape of a passwordless login, so if a supplier portal is ever
// built this becomes its sign-in rather than being thrown away.
//
// The link additionally expires with the order's confirmation window and is
// bound to the supplier's email, so rotating that address invalidates every
// link already in the wild.

const CODE_TTL_MINUTES = 15;
const MAX_CODE_ATTEMPTS = 5;
export const DEFAULT_CONFIRM_DAYS = 7;

function secret(): string {
  const s = process.env.SESSION_SECRET || process.env.SHOPIFY_API_SECRET;
  if (!s) throw new Error("SESSION_SECRET or SHOPIFY_API_SECRET must be set to issue confirmation links.");
  return s;
}

// Email is part of the signed material, so changing the supplier's address
// silently retires every link previously sent to the old one.
export function signPurchaseOrderToken(purchaseOrderId: string, supplierEmail: string | null): string {
  return createHmac("sha256", secret())
    .update(`po-confirm:${purchaseOrderId}:${(supplierEmail ?? "").trim().toLowerCase()}`)
    .digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  // Length check first — timingSafeEqual throws on a mismatch.
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export function verifyPurchaseOrderToken(
  purchaseOrderId: string,
  supplierEmail: string | null,
  token: string | null | undefined,
): boolean {
  if (!token) return false;
  return safeEqual(signPurchaseOrderToken(purchaseOrderId, supplierEmail), token);
}

const hashCode = (code: string) => createHash("sha256").update(`${secret()}:${code}`).digest("hex");

export function purchaseOrderConfirmUrl(purchaseOrderId: string, supplierEmail: string | null): string | null {
  const base = process.env.SHOPIFY_APP_URL?.replace(/\/$/, "");
  if (!base) return null;
  return `${base}/po/confirm/${purchaseOrderId}?token=${signPurchaseOrderToken(purchaseOrderId, supplierEmail)}`;
}

// The deadline for a given order, from the store's configured window. Frozen
// onto the order when it's sent so a later settings change can't move a date
// the supplier was already given in writing.
export function confirmationDeadline(from: Date, days: number): Date {
  return new Date(from.getTime() + Math.max(1, days) * 24 * 60 * 60 * 1000);
}

export type ConfirmationState = "confirmed" | "awaiting" | "expired" | "not_sent";

// Derived, never stored: a status column would need a cron to stay honest and
// would be wrong for the window between expiry and the next run.
export function confirmationState(po: {
  status?: string;
  confirmedAt: Date | null;
  confirmationExpiresAt: Date | null;
}, now = new Date()): ConfirmationState {
  if (
    po.confirmedAt ||
    po.status === "confirmed" ||
    po.status === "partially_received" ||
    po.status === "received"
  ) {
    return "confirmed";
  }
  if (!po.confirmationExpiresAt) return "not_sent";
  return po.confirmationExpiresAt.getTime() < now.getTime() ? "expired" : "awaiting";
}

export type ConfirmablePurchaseOrder = {
  id: string;
  poNumber: number;
  status: string;
  state: ConfirmationState;
  confirmedAt: Date | null;
  confirmationExpiresAt: Date | null;
  supplierName: string;
  supplierEmail: string | null;
  storeName: string;
  lineCount: number;
};

export async function loadConfirmablePurchaseOrder(id: string): Promise<ConfirmablePurchaseOrder | null> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: { supplier: true, _count: { select: { lineItems: true } } },
  });
  if (!po) return null;
  return {
    id: po.id,
    poNumber: po.poNumber,
    status: po.status,
    state: confirmationState(po),
    confirmedAt: po.confirmedAt,
    confirmationExpiresAt: po.confirmationExpiresAt,
    supplierName: po.supplier?.name ?? po.platformName ?? "Platform Order",
    supplierEmail: po.supplier?.email ?? null,
    storeName: po.shop.replace(".myshopify.com", ""),
    lineCount: po._count.lineItems,
  };
}

// Masked for display: enough for the supplier to recognise which mailbox to
// check, without printing the full address to whoever opened the link.
export function maskEmail(email: string | null): string {
  if (!email) return "the address on file";
  const [user, domain] = email.split("@");
  if (!domain) return "the address on file";
  const head = user.slice(0, Math.min(2, user.length));
  return `${head}${"•".repeat(Math.max(3, user.length - head.length))}@${domain}`;
}

export type IssueCodeResult =
  | { ok: true; code: string; email: string; expiresAt: Date }
  | { ok: false; error: string };

// Mints a fresh code and returns it to the caller to email. Deliberately not
// returned to the browser — the whole point is that it travels via the
// supplier's mailbox.
export async function issueConfirmCode(id: string): Promise<IssueCodeResult> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: { supplier: { select: { email: true } } },
  });
  if (!po) return { ok: false, error: "That purchase order no longer exists." };
  if (po.confirmedAt) return { ok: false, error: "This order has already been confirmed." };
  if (po.status === "cancelled") return { ok: false, error: "This purchase order was cancelled." };
  if (confirmationState(po) === "expired") {
    return { ok: false, error: "This confirmation link has expired. Please ask the buyer to resend the order." };
  }
  const email = po.supplier?.email?.trim();
  if (!email) return { ok: false, error: "This purchase order has no supplier email address on file." };

  // randomInt is the CSPRNG — Math.random would make codes predictable.
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000);
  await prisma.purchaseOrder.update({
    where: { id },
    // Attempts reset with each new code, so a fresh request isn't locked out
    // by failures against a code that no longer exists.
    data: { confirmCodeHash: hashCode(code), confirmCodeExpiresAt: expiresAt, confirmCodeAttempts: 0 },
  });
  return { ok: true, code, email, expiresAt };
}

export type ConfirmResult =
  | { ok: true; alreadyConfirmed: boolean }
  | { ok: false; error: string };

export async function confirmPurchaseOrderWithCode(id: string, code: string): Promise<ConfirmResult> {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: { supplier: { select: { email: true } } },
  });
  if (!po) return { ok: false, error: "That purchase order no longer exists." };
  // Idempotent: a supplier clicking twice, or a colleague finishing the flow,
  // must not read as a failure.
  if (po.confirmedAt) return { ok: true, alreadyConfirmed: true };
  if (po.status === "cancelled") return { ok: false, error: "This purchase order was cancelled." };
  if (confirmationState(po) === "expired") {
    return { ok: false, error: "This confirmation link has expired. Please ask the buyer to resend the order." };
  }
  if (!po.confirmCodeHash || !po.confirmCodeExpiresAt) {
    return { ok: false, error: "Request a code first." };
  }
  if (po.confirmCodeExpiresAt.getTime() < Date.now()) {
    return { ok: false, error: "That code has expired. Request a new one." };
  }
  if (po.confirmCodeAttempts >= MAX_CODE_ATTEMPTS) {
    return { ok: false, error: "Too many incorrect attempts. Request a new code." };
  }

  if (!safeEqual(po.confirmCodeHash, hashCode(code.trim()))) {
    // Counted in the database, not in memory: the limit has to survive
    // restarts and hold across however many machines are serving requests.
    await prisma.purchaseOrder.update({
      where: { id },
      data: { confirmCodeAttempts: { increment: 1 } },
    });
    const left = MAX_CODE_ATTEMPTS - (po.confirmCodeAttempts + 1);
    return {
      ok: false,
      error: left > 0 ? `That code isn't right. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many incorrect attempts. Request a new code.",
    };
  }

  // Confirming shouldn't rewind an order that's already delivering.
  const movesStatus = po.status === "ordered";
  await prisma.purchaseOrder.updateMany({
    where: { id, confirmedAt: null },
    data: {
      confirmedAt: new Date(),
      confirmedByEmail: po.supplier?.email ?? null,
      // Burn the code so the same one can't be replayed.
      confirmCodeHash: null,
      confirmCodeExpiresAt: null,
      confirmCodeAttempts: 0,
      ...(movesStatus ? { status: "confirmed" as const } : {}),
    },
  });
  return { ok: true, alreadyConfirmed: false };
}

// Merchant-side: they heard back by phone, or they're undoing a mistake.
export async function setConfirmedByMerchant(
  shop: string,
  id: string,
  confirmed: boolean,
): Promise<boolean> {
  const po = await prisma.purchaseOrder.findFirst({ where: { id, shop }, select: { status: true } });
  if (!po) return false;
  const res = await prisma.purchaseOrder.updateMany({
    where: { id, shop },
    data: confirmed
      ? { confirmedAt: new Date(), confirmedByEmail: null, ...(po.status === "ordered" ? { status: "confirmed" as const } : {}) }
      // Undo returns it to `ordered` only if confirming is what moved it —
      // an order that's already receiving stays where it is.
      : { confirmedAt: null, confirmedByEmail: null, ...(po.status === "confirmed" ? { status: "ordered" as const } : {}) },
  });
  return res.count > 0;
}
