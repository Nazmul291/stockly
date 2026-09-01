import { useState, useRef, type ReactNode } from "react";
import { useSSEData } from "../../hooks/use-sse-data";
import { SalesVelocityBadge } from "./SalesVelocityBadge";
import { StockOutBadge } from "./StockOutBadge";
import type { ProductDemandForecast } from "../../lib/product-detail.server";

type ForecastPoint = { date: string; stockLevel: number };
type ForecastStreamData = {
  history: ForecastPoint[];
  forecast: ForecastPoint[];
  stockOutDate: string | null;
  currentQuantity: number;
  avgDailySales: number | null;
};

export function formatShortDate(dateStr: string): string {
  return new Date(`${dateStr}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function statCard(label: string, value: ReactNode, icon: string) {
  return (
    <div
      key={label}
      style={{
        flex: 1,
        minWidth: 140,
        background: "#ffffff",
        border: "1px solid #e5e7eb",
        borderRadius: 10,
        padding: "12px 16px",
        boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", color: "#6b7280", fontSize: 12, fontWeight: 500 }}>
        <span>{label}</span>
        <span style={{ fontSize: 14 }}>{icon}</span>
      </div>
      <div style={{ fontSize: 16, fontWeight: 700, color: "#111827", marginTop: 2 }}>{value}</div>
    </div>
  );
}

// Converts discrete data points into a smooth cubic Bézier SVG curve path
function getSmoothSvgPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

// High-fidelity, smooth interactive SVG demand forecast chart
function ForecastChart({
  history,
  forecast,
  stockOutDate,
}: {
  history: ForecastPoint[];
  forecast: ForecastPoint[];
  stockOutDate: string | null;
}) {
  const all = [...history, ...forecast];
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  if (all.length < 2) {
    return (
      <div style={{ padding: "32px 16px", textAlign: "center", color: "#9ca3af", background: "#f9fafb", borderRadius: 10, border: "1px dashed #e5e7eb" }}>
        <p style={{ fontSize: 13, margin: 0 }}>Not enough sales velocity history to project demand curve yet.</p>
      </div>
    );
  }

  const W = 680;
  const H = 220;
  const PAD_L = 40;
  const PAD_R = 20;
  const PAD_T = 28;
  const PAD_B = 30;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  const maxY = Math.max(...all.map((p) => p.stockLevel), 1);
  const totalCount = history.length + forecast.length - 1; // forecast[0] connects to history's last point
  const xScale = (i: number) => PAD_L + (i / Math.max(1, totalCount)) * plotW;
  const yScale = (v: number) => PAD_T + (1 - Math.max(0, v) / maxY) * plotH;
  const baselineY = yScale(0);

  const historyPoints = history.map((p, i) => ({ x: xScale(i), y: yScale(p.stockLevel), ...p, isForecast: false }));
  const forecastStartIndex = history.length - 1;
  const forecastPoints = forecast.map((p, i) => ({
    x: xScale(forecastStartIndex + i),
    y: yScale(p.stockLevel),
    ...p,
    isForecast: true,
  }));

  // Combined timeline points for interactive hover
  const combinedPoints = [
    ...historyPoints,
    ...forecastPoints.slice(1), // omit duplicate join point
  ];

  const historyPath = getSmoothSvgPath(historyPoints);
  const forecastPath = getSmoothSvgPath(forecastPoints);

  const historyAreaPath = `${historyPath} L ${historyPoints[historyPoints.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${historyPoints[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
  const forecastAreaPath = `${forecastPath} L ${forecastPoints[forecastPoints.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${forecastPoints[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

  const todayPoint = historyPoints[historyPoints.length - 1];
  const stockOutIndex = stockOutDate ? forecast.findIndex((p) => p.date === stockOutDate) : -1;
  const stockOutPoint = stockOutIndex >= 0 ? forecastPoints[stockOutIndex] : null;

  // Grid steps (4 horizontal slices)
  const yTicks = [0, Math.round(maxY * 0.33), Math.round(maxY * 0.66), Math.round(maxY)];

  // Mouse hover tracking
  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    let closestIdx = 0;
    let closestDist = Infinity;
    combinedPoints.forEach((p, idx) => {
      const dist = Math.abs(p.x - svgX);
      if (dist < closestDist) {
        closestDist = dist;
        closestIdx = idx;
      }
    });
    setHoverIndex(closestIdx);
  }

  const activePoint = hoverIndex !== null ? combinedPoints[hoverIndex] : null;

  return (
    <div
      style={{
        background: "#ffffff",
        border: "1px solid #e5e7eb",
        borderRadius: 12,
        padding: "16px 18px",
        boxShadow: "0 1px 3px rgba(0,0,0,0.03)",
        position: "relative",
      }}
    >
      {/* Header Legend */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 500, color: "#374151" }}>
            <span style={{ width: 12, height: 3, background: "#10b981", borderRadius: 2, display: "inline-block" }} />
            Historical Stock (Est.)
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 500, color: "#4f46e5" }}>
            <span style={{ width: 12, height: 0, borderTop: "2.5px dashed #4f46e5", display: "inline-block" }} />
            Projected Forecast
          </span>
          {stockOutDate && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 600, color: "#dc2626", background: "#fef2f2", padding: "2px 8px", borderRadius: 12, border: "1px solid #fecaca" }}>
              ⚠️ Stockout: {formatShortDate(stockOutDate)}
            </span>
          )}
        </div>
        <span style={{ fontSize: 11, color: "#9ca3af" }}>30-Day Trend &amp; Projections</span>
      </div>

      {/* SVG Canvas */}
      <div style={{ position: "relative" }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          style={{ width: "100%", height: 220, display: "block", overflow: "visible", cursor: "crosshair" }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            {/* History Emerald Gradient */}
            <linearGradient id="historyGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
              <stop offset="85%" stopColor="#10b981" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
            </linearGradient>

            {/* Forecast Indigo Gradient */}
            <linearGradient id="forecastGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.22" />
              <stop offset="85%" stopColor="#6366f1" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
            </linearGradient>

            {/* Subtle Drop Shadow */}
            <filter id="lineGlow" x="-10%" y="-10%" width="120%" height="120%">
              <feDropShadow dx="0" dy="2" stdDeviation="2" floodOpacity="0.1" />
            </filter>
          </defs>

          {/* Gridlines & Y-Axis Labels */}
          {yTicks.map((tickVal) => {
            const y = yScale(tickVal);
            return (
              <g key={tickVal}>
                <line x1={PAD_L} y1={y} x2={W - PAD_R} y2={y} stroke="#f1f5f9" strokeWidth={1} strokeDasharray="3,3" />
                <text x={PAD_L - 8} y={y + 3.5} fontSize={10} fill="#94a3b8" textAnchor="end" fontWeight={500}>
                  {tickVal}
                </text>
              </g>
            );
          })}

          {/* Area Fills */}
          <path d={historyAreaPath} fill="url(#historyGradient)" />
          <path d={forecastAreaPath} fill="url(#forecastGradient)" />

          {/* "Today / Forecast Starts" Reference Line */}
          <line
            x1={todayPoint.x}
            y1={PAD_T}
            x2={todayPoint.x}
            y2={baselineY}
            stroke="#94a3b8"
            strokeWidth={1.5}
            strokeDasharray="3,3"
          />
          <text x={todayPoint.x} y={PAD_T - 8} fontSize={9.5} fontWeight={600} fill="#64748b" textAnchor="middle">
            Today
          </text>

          {/* Stockout Reference Marker */}
          {stockOutPoint && (
            <g>
              <line
                x1={stockOutPoint.x}
                y1={PAD_T}
                x2={stockOutPoint.x}
                y2={baselineY}
                stroke="#ef4444"
                strokeWidth={1.5}
                strokeDasharray="3,3"
              />
              <circle cx={stockOutPoint.x} cy={stockOutPoint.y} r={4.5} fill="#ef4444" stroke="#fff" strokeWidth={2} />
            </g>
          )}

          {/* Smooth Lines */}
          <path d={historyPath} fill="none" stroke="#059669" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" filter="url(#lineGlow)" />
          <path d={forecastPath} fill="none" stroke="#4f46e5" strokeWidth={2.5} strokeDasharray="6,4" strokeLinecap="round" strokeLinejoin="round" />

          {/* Today Indicator Dot */}
          <circle cx={todayPoint.x} cy={todayPoint.y} r={6} fill="rgba(79, 70, 229, 0.2)" />
          <circle cx={todayPoint.x} cy={todayPoint.y} r={3.5} fill="#4f46e5" stroke="#ffffff" strokeWidth={1.5} />

          {/* X-Axis Date Labels */}
          <text x={PAD_L} y={H - 8} fontSize={9.5} fill="#94a3b8" textAnchor="start" fontWeight={500}>
            {formatShortDate(history[0].date)}
          </text>
          <text x={todayPoint.x} y={H - 8} fontSize={9.5} fill="#64748b" textAnchor="middle" fontWeight={600}>
            {formatShortDate(todayPoint.date)}
          </text>
          <text x={W - PAD_R} y={H - 8} fontSize={9.5} fill="#94a3b8" textAnchor="end" fontWeight={500}>
            {formatShortDate(forecast[forecast.length - 1].date)}
          </text>

          {/* Active Hover Marker */}
          {activePoint && (
            <g>
              <line
                x1={activePoint.x}
                y1={PAD_T}
                x2={activePoint.x}
                y2={baselineY}
                stroke="#3b82f6"
                strokeWidth={1.2}
                strokeDasharray="2,2"
              />
              <circle cx={activePoint.x} cy={activePoint.y} r={6} fill="rgba(59, 130, 246, 0.25)" />
              <circle cx={activePoint.x} cy={activePoint.y} r={4} fill={activePoint.isForecast ? "#4f46e5" : "#059669"} stroke="#ffffff" strokeWidth={2} />
            </g>
          )}
        </svg>

        {/* Floating Tooltip */}
        {activePoint && (
          <div
            style={{
              position: "absolute",
              left: Math.min(Math.max(activePoint.x - 65, 10), W - 140),
              top: Math.max(10, activePoint.y - 60),
              background: "rgba(15, 23, 42, 0.92)",
              backdropFilter: "blur(6px)",
              color: "#ffffff",
              borderRadius: 8,
              padding: "6px 10px",
              fontSize: 11,
              pointerEvents: "none",
              boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
              zIndex: 10,
              whiteSpace: "nowrap",
            }}
          >
            <div style={{ fontWeight: 600, color: "#94a3b8", fontSize: 10 }}>{formatShortDate(activePoint.date)}</div>
            <div style={{ fontSize: 13, fontWeight: 700, marginTop: 1 }}>
              {activePoint.stockLevel} units
            </div>
            <div style={{ fontSize: 9.5, color: activePoint.isForecast ? "#a5b4fc" : "#6ee7b7", marginTop: 2 }}>
              {activePoint.isForecast ? "● Projected Forecast" : "● Estimated Stock"}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function DemandForecastSection({
  productId,
  demandForecast,
}: {
  productId: string;
  demandForecast: ProductDemandForecast | null;
}) {
  // Lazy, fetched only once this section is actually rendered (Enterprise
  // plans only — demandForecast is null otherwise) — the extra Shopify
  // Orders round-trip never blocks the main product-detail page load.
  const { data, error } = useSSEData<ForecastStreamData>(
    demandForecast ? `/api/product-forecast-stream?productId=${productId}` : null,
  );

  if (!demandForecast) return null;

  const { avgDailySales, stockOutDays, recommendedQuantity, orderByDate } = demandForecast;

  return (
    // id target for the dashboard's "View Forecast" link
    // (RecommendedActionBanner.tsx) — scrolls straight here instead of
    // just landing on the page.
    <div id="demand-forecast" style={{ marginTop: 24, marginBottom: 24, scrollMarginTop: 16 }}>
      <s-section heading="Demand Forecast">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
          {statCard("Sales Velocity", <SalesVelocityBadge unitsPerDay={avgDailySales} />, "⚡")}
          {statCard("Days of Stock Left", <StockOutBadge days={stockOutDays} />, "⏳")}
          {statCard("Reorder Target", `${recommendedQuantity} unit${recommendedQuantity === 1 ? "" : "s"}`, "🎯")}
          {statCard("Order By Date", orderByDate ? formatShortDate(orderByDate) : "—", "📅")}
        </div>

        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "#374151" }}>Sales &amp; Forecast Curves</span>
            <span
              title="Estimated stock level is reconstructed backward from today's known quantity using recent daily sales — a restock during this window won't be reflected, so treat it as an estimate, not an exact history."
              style={{ cursor: "help", color: "#9ca3af", fontSize: 13 }}
            >
              ⓘ
            </span>
          </div>
          {error ? (
            <div style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8, padding: "12px 16px", color: "#991b1b", fontSize: 13 }}>
              Couldn&apos;t load sales history: {error}
            </div>
          ) : !data ? (
            <div className="skeleton-text" style={{ width: "100%", height: 220, borderRadius: 12 }} />
          ) : (
            <ForecastChart history={data.history} forecast={data.forecast} stockOutDate={data.stockOutDate} />
          )}
        </div>
      </s-section>
    </div>
  );
}
