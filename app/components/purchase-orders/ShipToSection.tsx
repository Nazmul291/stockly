import { useEffect, useState } from "react";
import { useFetcher } from "react-router";

// Where a purchase order's goods should be delivered.
//
// Default is the location the PO is raised against — the overwhelmingly
// common case, so it costs no clicks. Ticking the box opens a secondary
// address, and the flow deliberately differs depending on whether the shop
// has one saved already:
//
//   nothing saved  -> a blank form; whatever is typed is saved for next time
//   something saved -> offered back ("Deliver to X again?") with Yes / No,
//                      where No falls through to the same blank form
//
// That asymmetry is the point: the merchant types an address once, and every
// later order is a single click.

export type SavedShipTo = {
  id: string;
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

export type ShipToValue = {
  savedId?: string;
  label?: string;
  contactName?: string;
  phone?: string;
  address1?: string;
  address2?: string;
  city?: string;
  province?: string;
  zip?: string;
  country?: string;
};

const input: React.CSSProperties = {
  width: "100%", border: "1px solid #d1d5db", borderRadius: 6,
  padding: "7px 10px", fontSize: 13, boxSizing: "border-box",
};
const labelText: React.CSSProperties = {
  display: "block", fontSize: 12, fontWeight: 500, color: "#6b7280", marginBottom: 4,
};

// Wrapping the control in its own <label> keeps the text and the input
// associated without hand-managing ids across eight fields.
function Field({
  title, value, onChange, placeholder, style,
}: {
  title: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  style?: React.CSSProperties;
}) {
  return (
    <label style={style}>
      <span style={labelText}>{title}</span>
      <input style={input} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function summarise(a: SavedShipTo): string {
  return [a.address1, a.city, a.province, a.zip, a.country].filter(Boolean).join(", ");
}

export function ShipToSection({
  defaultLocationName,
  value,
  onChange,
}: {
  defaultLocationName: string | null;
  value: ShipToValue | null;
  onChange: (next: ShipToValue | null) => void;
}) {
  const fetcher = useFetcher<{ locations: SavedShipTo[] }>();
  const [elsewhere, setElsewhere] = useState(false);
  // null = haven't answered the "use it again?" prompt yet.
  const [reuseSaved, setReuseSaved] = useState<boolean | null>(null);

  const saved = fetcher.data?.locations ?? [];
  const suggestion = saved[0] ?? null;
  const loading = fetcher.state !== "idle";

  // Loaded lazily, the first time the merchant asks for another destination.
  useEffect(() => {
    if (elsewhere && fetcher.state === "idle" && fetcher.data === undefined) {
      fetcher.load("/api/shipping-locations");
    }
  }, [elsewhere, fetcher]);

  const set = (patch: Partial<ShipToValue>) => onChange({ ...(value ?? {}), ...patch });

  function toggle(next: boolean) {
    setElsewhere(next);
    setReuseSaved(null);
    // Clearing on untick matters: a half-filled address left behind would be
    // submitted even though the checkbox says "deliver to the PO location".
    onChange(next ? {} : null);
  }

  return (
    <div style={{ marginBottom: 20, padding: 12, background: "#f9fafb", borderRadius: 8, border: "1px solid #e5e7eb" }}>
      <label style={{ display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" }}>
        <input type="checkbox" aria-label="Deliver to a different location" checked={elsewhere} onChange={(e) => toggle(e.target.checked)} style={{ marginTop: 2 }} />
        <span>
          <span style={{ fontSize: 13, fontWeight: 600, color: "#111827" }}>Deliver to a different location</span>
          <span style={{ display: "block", fontSize: 12, color: "#6b7280", marginTop: 2 }}>
            {elsewhere
              ? "The supplier will be given the address below."
              : `Goods will be delivered to ${defaultLocationName || "the location this order is raised for"}.`}
          </span>
        </span>
      </label>

      {elsewhere && (
        <div style={{ marginTop: 12 }}>
          {loading && <p style={{ margin: 0, fontSize: 12, color: "#9ca3af" }}>Loading saved addresses…</p>}

          {/* Offer the last address back before asking anyone to type. */}
          {!loading && suggestion && reuseSaved === null && (
            <div style={{ padding: 12, background: "#eef2ff", border: "1px solid #c7d2fe", borderRadius: 8 }}>
              <div style={{ fontSize: 13, color: "#111827", fontWeight: 600 }}>
                Deliver to “{suggestion.label}” again?
              </div>
              <div style={{ fontSize: 12, color: "#4b5563", marginTop: 2 }}>{summarise(suggestion)}</div>
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button
                  type="button"
                  onClick={() => { setReuseSaved(true); onChange({ savedId: suggestion.id }); }}
                  style={{ padding: "6px 14px", borderRadius: 6, border: "none", background: "#4f46e5", color: "#fff", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
                >
                  Yes, use this
                </button>
                <button
                  type="button"
                  onClick={() => { setReuseSaved(false); onChange({}); }}
                  style={{ padding: "6px 14px", borderRadius: 6, border: "1px solid #d1d5db", background: "#fff", color: "#374151", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
                >
                  No, use a different address
                </button>
              </div>
            </div>
          )}

          {!loading && suggestion && reuseSaved === true && (
            <div style={{ padding: 12, background: "#ecfdf5", border: "1px solid #a7f3d0", borderRadius: 8, fontSize: 12.5, color: "#065f46" }}>
              Delivering to <strong>{suggestion.label}</strong> — {summarise(suggestion)}
              <button
                type="button"
                onClick={() => { setReuseSaved(false); onChange({}); }}
                style={{ marginLeft: 10, background: "none", border: "none", color: "#065f46", textDecoration: "underline", fontSize: 12, cursor: "pointer", padding: 0 }}
              >
                change
              </button>
            </div>
          )}

          {/* Blank form: either nothing was saved, or they declined the offer. */}
          {!loading && (!suggestion || reuseSaved === false) && (
            <>
              {saved.length > 1 && (
                <label style={{ display: "block", marginBottom: 10 }}>
                  <span style={labelText}>Use a saved address</span>
                  <select
                    style={input}
                    defaultValue=""
                    onChange={(e) => e.target.value && onChange({ savedId: e.target.value })}
                  >
                    <option value="">Type a new address below…</option>
                    {saved.map((a) => (
                      <option key={a.id} value={a.id}>{a.label} — {summarise(a)}</option>
                    ))}
                  </select>
                </label>
              )}

              <p style={{ margin: "0 0 8px", fontSize: 12, color: "#6b7280" }}>
                This address is saved automatically, so next time it&rsquo;s one click.
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <Field title="Name for this location" placeholder="e.g. Brooklyn 3PL" style={{ gridColumn: "1 / -1" }}
                       value={value?.label ?? ""} onChange={(v) => set({ label: v })} />
                <Field title="Address" style={{ gridColumn: "1 / -1" }}
                       value={value?.address1 ?? ""} onChange={(v) => set({ address1: v })} />
                <Field title="City" value={value?.city ?? ""} onChange={(v) => set({ city: v })} />
                <Field title="State / Province" value={value?.province ?? ""} onChange={(v) => set({ province: v })} />
                <Field title="ZIP / Postcode" value={value?.zip ?? ""} onChange={(v) => set({ zip: v })} />
                <Field title="Country" value={value?.country ?? ""} onChange={(v) => set({ country: v })} />
                <Field title="Contact name" value={value?.contactName ?? ""} onChange={(v) => set({ contactName: v })} />
                <Field title="Phone" value={value?.phone ?? ""} onChange={(v) => set({ phone: v })} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
