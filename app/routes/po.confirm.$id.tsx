import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import {
  confirmPurchaseOrderWithCode,
  issueConfirmCode,
  loadConfirmablePurchaseOrder,
  maskEmail,
  verifyPurchaseOrderToken,
} from "../lib/po-confirm.server";
import { sendSupplierConfirmCodeEmail } from "../lib/notifications";
import prisma from "../db.server";

// Public confirmation page for suppliers. No Shopify session — the link's
// HMAC plus a code emailed to the supplier are the credentials.
//
// Nothing is confirmed by a GET. Corporate mail scanners and link-preview
// bots fetch every URL in an incoming email; if opening the page acted, a
// supplier's own security software would confirm orders before a human read
// them. Both steps are POSTs behind buttons.

async function guard(id: string, token: string | null) {
  const po = await loadConfirmablePurchaseOrder(id);
  if (!po) return { ok: false as const, reason: "missing" as const };
  if (!verifyPurchaseOrderToken(id, po.supplierEmail, token)) {
    return { ok: false as const, reason: "invalid" as const };
  }
  return { ok: true as const, po };
}

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const id = params.id!;
  const token = new URL(request.url).searchParams.get("token");
  const res = await guard(id, token);
  if (!res.ok) return { ok: false as const, reason: res.reason };
  return {
    ok: true as const,
    token,
    po: {
      poNumber: res.po.poNumber,
      storeName: res.po.storeName,
      supplierName: res.po.supplierName,
      lineCount: res.po.lineCount,
      state: res.po.state,
      maskedEmail: maskEmail(res.po.supplierEmail),
      expiresAt: res.po.confirmationExpiresAt?.toISOString() ?? null,
    },
  };
};

export const action = async ({ params, request }: ActionFunctionArgs) => {
  const id = params.id!;
  const form = await request.formData();
  // Re-checked on every POST: the loader having run earlier proves nothing
  // about who is submitting now.
  const res = await guard(id, form.get("token") as string | null);
  if (!res.ok) return { error: "This confirmation link is not valid." };

  if (form.get("step") === "request") {
    const issued = await issueConfirmCode(id);
    if (!issued.ok) return { error: issued.error };
    const sent = await sendSupplierConfirmCodeEmail(
      (await prisma.purchaseOrder.findUnique({ where: { id }, select: { shop: true } }))!.shop,
      issued.email,
      res.po.poNumber,
      issued.code,
      issued.expiresAt,
    );
    return sent
      ? { codeSent: true }
      : { error: "We couldn't send the code just now. Please try again in a moment." };
  }

  const code = ((form.get("code") as string) ?? "").trim();
  if (!/^\d{6}$/.test(code)) return { codeSent: true, error: "Enter the 6-digit code from the email." };
  const result = await confirmPurchaseOrderWithCode(id, code);
  return result.ok
    ? { confirmed: true, alreadyConfirmed: result.alreadyConfirmed }
    : { codeSent: true, error: result.error };
};

const page: React.CSSProperties = {
  minHeight: "100vh", margin: 0, background: "#f3f4f6", display: "flex",
  alignItems: "center", justifyContent: "center", padding: 24,
  fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
};
const card: React.CSSProperties = {
  background: "#fff", borderRadius: 14, padding: "32px 30px", maxWidth: 460, width: "100%",
  boxShadow: "0 4px 24px rgba(0,0,0,0.08)", textAlign: "center",
};
const button: React.CSSProperties = {
  background: "#2563eb", color: "#fff", border: "none", borderRadius: 8,
  padding: "12px 26px", fontSize: 14, fontWeight: 700, cursor: "pointer", width: "100%",
};

function Shell({ emoji, title, children }: { emoji: string; title: string; children?: React.ReactNode }) {
  return (
    <div style={page}>
      <div style={card}>
        <div style={{ fontSize: 34, marginBottom: 10 }}>{emoji}</div>
        <h1 style={{ fontSize: 19, fontWeight: 800, color: "#0f172a", margin: "0 0 8px" }}>{title}</h1>
        {children}
      </div>
    </div>
  );
}

export default function ConfirmPurchaseOrder() {
  const data = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const nav = useNavigation();
  const busy = nav.state !== "idle";

  if (!data.ok) {
    return (
      <Shell emoji="🔒" title={data.reason === "missing" ? "Purchase order not found" : "This link isn't valid"}>
        <p style={{ fontSize: 13.5, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
          Please reply to the purchase order email and we&rsquo;ll send a fresh confirmation link.
        </p>
      </Shell>
    );
  }

  const { po, token } = data;
  const err = actionData && "error" in actionData ? actionData.error : null;
  const confirmed = (actionData && "confirmed" in actionData && actionData.confirmed) || po.state === "confirmed";
  const codeSent = actionData && "codeSent" in actionData && actionData.codeSent;

  if (confirmed) {
    return (
      <Shell emoji="✅" title="Order confirmed">
        <p style={{ fontSize: 13.5, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
          Thank you — {po.storeName} has been notified that purchase order{" "}
          <strong style={{ color: "#0f172a" }}>PO-{po.poNumber}</strong> is confirmed.
        </p>
      </Shell>
    );
  }

  if (po.state === "expired") {
    return (
      <Shell emoji="⏳" title="This confirmation window has closed">
        <p style={{ fontSize: 13.5, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
          Purchase order <strong style={{ color: "#0f172a" }}>PO-{po.poNumber}</strong> was not confirmed in time.
          Please contact {po.storeName} and they can reissue it.
        </p>
      </Shell>
    );
  }

  const deadline = po.expiresAt
    ? new Date(po.expiresAt).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" })
    : null;

  return (
    <Shell emoji={codeSent ? "✉️" : "📋"} title={codeSent ? "Check your email" : `Confirm purchase order PO-${po.poNumber}`}>
      <p style={{ fontSize: 13.5, color: "#64748b", lineHeight: 1.7, margin: "0 0 18px" }}>
        {codeSent ? (
          <>We sent a 6-digit code to <strong style={{ color: "#0f172a" }}>{po.maskedEmail}</strong>. Enter it below to confirm.</>
        ) : (
          <>
            {po.lineCount} item{po.lineCount === 1 ? "" : "s"} from {po.storeName}, for {po.supplierName}.
            {" "}To confirm, we&rsquo;ll email a short code to <strong style={{ color: "#0f172a" }}>{po.maskedEmail}</strong>.
            {deadline && <> This order must be confirmed by <strong style={{ color: "#0f172a" }}>{deadline}</strong>.</>}
          </>
        )}
      </p>

      {err && (
        <p style={{ fontSize: 12.5, color: "#991b1b", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, padding: "8px 12px", margin: "0 0 14px" }}>
          {err}
        </p>
      )}

      <Form method="post">
        <input type="hidden" name="token" value={token ?? ""} />
        {codeSent ? (
          <>
            <input type="hidden" name="step" value="verify" />
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              aria-label="6-digit confirmation code"
              style={{
                width: "100%", boxSizing: "border-box", textAlign: "center", letterSpacing: "0.35em",
                fontSize: 22, fontWeight: 700, padding: "12px", borderRadius: 8,
                border: "1px solid #d1d5db", marginBottom: 12,
              }}
            />
            <button type="submit" disabled={busy} style={{ ...button, background: busy ? "#9ca3af" : "#2563eb" }}>
              {busy ? "Confirming…" : "Confirm this order"}
            </button>
          </>
        ) : (
          <>
            <input type="hidden" name="step" value="request" />
            <button type="submit" disabled={busy} style={{ ...button, background: busy ? "#9ca3af" : "#2563eb" }}>
              {busy ? "Sending…" : "Email me a code"}
            </button>
          </>
        )}
      </Form>

      {codeSent && (
        <Form method="post" style={{ marginTop: 10 }}>
          <input type="hidden" name="token" value={token ?? ""} />
          <input type="hidden" name="step" value="request" />
          <button type="submit" disabled={busy} style={{ background: "none", border: "none", color: "#2563eb", fontSize: 12.5, textDecoration: "underline", cursor: "pointer" }}>
            Send a new code
          </button>
        </Form>
      )}

      <p style={{ fontSize: 12, color: "#94a3b8", margin: "14px 0 0" }}>
        Need to change something? Just reply to the purchase order email.
      </p>
    </Shell>
  );
}
