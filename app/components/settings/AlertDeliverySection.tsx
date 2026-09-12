import { Toggle, fieldLabel, helpText } from "../IntegrationControls";
import { DIGEST_TIMEZONES, HOUR_OPTIONS, formatHourLabel } from "../../lib/timezones";

export function AlertDeliverySection({
  alertBatchHour,
  digestTimezone,
  lowStockMuted,
  outOfStockMuted,
  restockMuted,
  onAlertBatchHourChange,
  onDigestTimezoneChange,
  onLowStockMutedChange,
  onOutOfStockMutedChange,
  onRestockMutedChange,
}: {
  alertBatchHour: number;
  digestTimezone: string;
  lowStockMuted: boolean;
  outOfStockMuted: boolean;
  restockMuted: boolean;
  onAlertBatchHourChange: (v: number) => void;
  onDigestTimezoneChange: (v: string) => void;
  onLowStockMutedChange: (v: boolean) => void;
  onOutOfStockMutedChange: (v: boolean) => void;
  onRestockMutedChange: (v: boolean) => void;
}) {
  return (
    <div style={{ marginTop: 24 }}>
      <s-section heading="Alert Delivery">
        <p style={{ fontSize: 14, color: "#6b7280", marginTop: 0, marginBottom: 16 }}>
          Controls <strong>Email and Slack notifications</strong> for low-stock, out-of-stock, and back-in-stock alerts.
          A combined daily summary is sent once a day at your chosen time.
          In-app alert history, WhatsApp, Klaviyo, Asana, and Shopify Flow are unaffected and always send immediately.
        </p>

        <input type="hidden" name="alertDeliveryMode" value="daily" />

        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 8 }}>
          <div>
            <label htmlFor="alertBatchHour" style={fieldLabel}>Sent at</label>
            <select
              id="alertBatchHour"
              name="alertBatchHour"
              value={alertBatchHour}
              onChange={(e) => onAlertBatchHourChange(parseInt(e.target.value, 10))}
              style={{ border: "1px solid #d1d5db", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: "#374151", width: "fit-content", minWidth: 140 }}
            >
              {HOUR_OPTIONS.map((h) => (
                <option key={h} value={h}>{formatHourLabel(h)}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="digestTimezone" style={fieldLabel}>Timezone</label>
            <select
              id="digestTimezone"
              name="digestTimezone"
              value={digestTimezone}
              onChange={(e) => onDigestTimezoneChange(e.target.value)}
              style={{ border: "1px solid #d1d5db", borderRadius: 8, padding: "9px 12px", fontSize: 14, color: "#374151", width: "fit-content", minWidth: 200 }}
            >
              {DIGEST_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>{tz.label}</option>
              ))}
            </select>
          </div>
        </div>

        <p style={helpText}>
          A combined summary of alert events will be delivered daily at this local hour.
        </p>

        <div style={{ marginTop: 20 }}>
          <p style={fieldLabel}>Choose which alerts to receive</p>
          <Toggle
            label="Low stock alerts"
            description="Send Email and Slack alerts when stock runs low."
            checked={!lowStockMuted}
            onChange={(v) => onLowStockMutedChange(!v)}
          />
          <Toggle
            label="Out of stock alerts"
            description="Send Email and Slack alerts when a product sells out."
            checked={!outOfStockMuted}
            onChange={(v) => onOutOfStockMutedChange(!v)}
          />
          <Toggle
            label="Back in stock alerts"
            description="Send Email and Slack alerts when a product is back in stock."
            checked={!restockMuted}
            onChange={(v) => onRestockMutedChange(!v)}
          />
        </div>
      </s-section>
    </div>
  );
}
