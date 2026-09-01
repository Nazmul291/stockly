import { PO_TIMELINE, PO_STATUS_LABELS, timelineIndex, type PurchaseOrderStatusValue } from "../../lib/purchase-order-status";

// Where this order has got to, at a glance.
//
// "Ordered" and "Sent" are one step with two facts: the order was placed, and
// the supplier was told. Keeping them together stops a PO that was placed but
// whose email bounced from looking identical to one nobody has sent yet — the
// step shows as reached, with the missing half spelled out underneath.

export type TimelineProps = {
  status: PurchaseOrderStatusValue;
  orderType?: string;
  isPlatform?: boolean;
  createdAt: string;
  orderedAt: string | null;
  sentToSupplierAt: string | null;
  confirmedAt: string | null;
  receivedAt: string | null;
};

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : null;

export function PurchaseOrderTimeline(po: TimelineProps) {
  if (po.status === "cancelled") {
    return (
      <div style={{ padding: "10px 14px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, fontSize: 13, color: "#991b1b" }}>
        This purchase order was cancelled.
      </div>
    );
  }

  const isPlatformOrder = po.isPlatform || po.orderType === "platform";
  const current = timelineIndex(po.status);
  const detail: Record<string, string | null> = {
    draft: when(po.createdAt),
    ordered: when(po.orderedAt),
    confirmed: when(po.confirmedAt),
    partially_received: null,
    received: when(po.receivedAt),
  };

  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 0, flexWrap: "wrap", padding: "4px 0 8px" }}>
      {PO_TIMELINE.map((step, i) => {
        const reached = current >= i;
        const isCurrent = current === i;
        const stamp = detail[step];
        return (
          <div key={step} style={{ display: "flex", alignItems: "flex-start", flex: "1 1 110px", minWidth: 110 }}>
            <div style={{ textAlign: "center", flex: 1 }}>
              <div
                aria-hidden
                style={{
                  width: 22, height: 22, borderRadius: "50%", margin: "0 auto 6px",
                  background: reached ? (isCurrent ? "#4f46e5" : "#c7d2fe") : "#f3f4f6",
                  border: `2px solid ${reached ? "#4f46e5" : "#e5e7eb"}`,
                  color: isCurrent ? "#fff" : "#4f46e5",
                  fontSize: 12, lineHeight: "18px", fontWeight: 700,
                }}
              >
                {reached && !isCurrent ? "✓" : ""}
              </div>
              <div style={{ fontSize: 11.5, fontWeight: isCurrent ? 700 : 600, color: reached ? "#111827" : "#9ca3af" }}>
                {PO_STATUS_LABELS[step]}
              </div>
              {stamp && reached && (
                <div style={{ fontSize: 10.5, color: "#9ca3af", marginTop: 2 }}>{stamp}</div>
              )}
              {step === "ordered" && reached && !isPlatformOrder && (
                <div style={{ fontSize: 10.5, color: po.sentToSupplierAt ? "#059669" : "#c2410c", marginTop: 2 }}>
                  {po.sentToSupplierAt ? "sent to supplier" : "not sent yet"}
                </div>
              )}
            </div>
            {i < PO_TIMELINE.length - 1 && (
              <div
                aria-hidden
                style={{ height: 2, flex: "0 0 auto", width: 8, marginTop: 12, background: current > i ? "#4f46e5" : "#e5e7eb" }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
