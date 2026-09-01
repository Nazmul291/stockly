import { useState } from "react";
import type { LocationOption } from "../../lib/settings-data.server";

const LOCATION_MONITORING_OPTIONS = [
  {
    value: "all",
    label: "All Locations",
    desc: "Monitor inventory levels and trigger alerts across all store locations.",
  },
  {
    value: "selected",
    label: "Specific Locations Only",
    desc: "Only track inventory and alerts for chosen warehouses or retail stores. Unselected locations will be ignored.",
  },
];

export function LocationMonitoringSection({
  locationMonitoringMode,
  monitoredLocationIds,
  locations,
  onLocationMonitoringModeChange,
  onMonitoredLocationIdsChange,
}: {
  locationMonitoringMode: string;
  monitoredLocationIds: string[];
  locations: LocationOption[];
  onLocationMonitoringModeChange: (mode: string) => void;
  onMonitoredLocationIdsChange: (ids: string[]) => void;
}) {
  const [search, setSearch] = useState("");

  const filteredLocations = locations.filter((loc) => {
    const q = search.toLowerCase();
    const nameMatch = loc.name.toLowerCase().includes(q);
    const addr = loc.address;
    const addrMatch = addr
      ? [addr.city, addr.province, addr.country].filter(Boolean).join(" ").toLowerCase().includes(q)
      : false;
    return nameMatch || addrMatch;
  });

  const isLocationSelected = (locId: string) => {
    const numericId = locId.split("/").pop();
    return monitoredLocationIds.some(
      (id) => id === locId || id === numericId || id.split("/").pop() === numericId,
    );
  };

  const toggleLocation = (locId: string) => {
    const numericId = locId.split("/").pop() ?? locId;
    if (isLocationSelected(locId)) {
      onMonitoredLocationIdsChange(
        monitoredLocationIds.filter(
          (id) => id !== locId && id !== numericId && id.split("/").pop() !== numericId,
        ),
      );
    } else {
      onMonitoredLocationIdsChange([...monitoredLocationIds, locId]);
    }
  };

  const handleSelectAll = () => {
    onMonitoredLocationIdsChange(locations.map((l) => l.id));
  };

  const handleDeselectAll = () => {
    onMonitoredLocationIdsChange([]);
  };

  return (
    <div style={{ marginTop: 24 }}>
      <s-section heading="Location Monitoring">
        <p style={{ fontSize: 14, color: "#6b7280", marginTop: 0, marginBottom: 16 }}>
          Choose which Shopify inventory locations Stockly monitors for low-stock alerts, out-of-stock actions, and reorder planning.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
          {LOCATION_MONITORING_OPTIONS.map((opt) => (
            <label
              key={opt.value}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                cursor: "pointer",
                padding: "12px 14px",
                borderRadius: 8,
                border: `1.5px solid ${locationMonitoringMode === opt.value ? "#4f46e5" : "#e5e7eb"}`,
                background: locationMonitoringMode === opt.value ? "#eef2ff" : "#fff",
                transition: "border-color 0.15s, background 0.15s",
              }}
            >
              <div
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: "50%",
                  border: `2px solid ${locationMonitoringMode === opt.value ? "#4f46e5" : "#d1d5db"}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {locationMonitoringMode === opt.value && (
                  <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#4f46e5" }} />
                )}
              </div>
              <input
                type="radio"
                name="_locationMonitoringRadio"
                value={opt.value}
                checked={locationMonitoringMode === opt.value}
                onChange={() => onLocationMonitoringModeChange(opt.value)}
                style={{ display: "none" }}
              />
              <div>
                <div
                  style={{
                    fontWeight: 600,
                    fontSize: 14,
                    color: locationMonitoringMode === opt.value ? "#4338ca" : "#111827",
                  }}
                >
                  {opt.label}
                </div>
                <div style={{ fontSize: 12, color: "#6b7280" }}>{opt.desc}</div>
              </div>
            </label>
          ))}
        </div>

        {locationMonitoringMode === "selected" && (
          <div
            style={{
              marginTop: 16,
              padding: 16,
              background: "#f9fafb",
              borderRadius: 8,
              border: "1px solid #e5e7eb",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                marginBottom: 12,
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 13, color: "#374151" }}>
                Select Locations to Track ({monitoredLocationIds.length} of {locations.length} selected)
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  onClick={handleSelectAll}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#4f46e5",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    padding: "4px 8px",
                  }}
                >
                  Select all
                </button>
                <span style={{ color: "#d1d5db" }}>|</span>
                <button
                  type="button"
                  onClick={handleDeselectAll}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#6b7280",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                    padding: "4px 8px",
                  }}
                >
                  Deselect all
                </button>
              </div>
            </div>

            {locations.length > 5 && (
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search locations by name or city..."
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  fontSize: 13,
                  border: "1px solid #d1d5db",
                  borderRadius: 6,
                  marginBottom: 12,
                  boxSizing: "border-box",
                }}
              />
            )}

            {locations.length === 0 ? (
              <div style={{ padding: 16, textAlign: "center", color: "#6b7280", fontSize: 13 }}>
                No active locations found for your Shopify store.
              </div>
            ) : filteredLocations.length === 0 ? (
              <div style={{ padding: 16, textAlign: "center", color: "#6b7280", fontSize: 13 }}>
                No locations match "{search}".
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 320, overflowY: "auto" }}>
                {filteredLocations.map((loc) => {
                  const selected = isLocationSelected(loc.id);
                  const addressStr = loc.address
                    ? [loc.address.city, loc.address.province, loc.address.country].filter(Boolean).join(", ")
                    : null;

                  return (
                    <label
                      key={loc.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 12,
                        padding: "10px 12px",
                        background: selected ? "#ffffff" : "#f3f4f6",
                        border: `1px solid ${selected ? "#6366f1" : "#e5e7eb"}`,
                        borderRadius: 6,
                        cursor: "pointer",
                        transition: "all 0.15s",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleLocation(loc.id)}
                        style={{
                          width: 16,
                          height: 16,
                          accentColor: "#4f46e5",
                          cursor: "pointer",
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13, color: "#111827" }}>
                          {loc.name}
                        </div>
                        {addressStr && (
                          <div style={{ fontSize: 12, color: "#6b7280", marginTop: 2 }}>
                            {addressStr}
                          </div>
                        )}
                      </div>
                      <span
                        style={{
                          fontSize: 11,
                          fontFamily: "monospace",
                          color: "#9ca3af",
                          background: "#e5e7eb",
                          padding: "2px 6px",
                          borderRadius: 4,
                        }}
                      >
                        ID: {loc.id.split("/").pop()}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {monitoredLocationIds.length === 0 && (
              <div
                style={{
                  marginTop: 12,
                  padding: "8px 12px",
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  borderRadius: 6,
                  fontSize: 12,
                  color: "#991b1b",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span>⚠️</span>
                <span>Please select at least one location. If no locations are selected, no inventory updates will be tracked.</span>
              </div>
            )}

            <div
              style={{
                marginTop: 12,
                padding: "10px 14px",
                background: "#fef3c7",
                border: "1px solid #fde68a",
                borderRadius: 8,
                fontSize: 12,
                color: "#92400e",
              }}
            >
              💡 <strong>Note:</strong> Inventory updates from unselected locations will be ignored. Product stock totals and alerts will only reflect quantities at the selected locations. Run <strong>Sync Products</strong> to re-aggregate existing inventory under the new locations filter.
            </div>
          </div>
        )}
      </s-section>
    </div>
  );
}
