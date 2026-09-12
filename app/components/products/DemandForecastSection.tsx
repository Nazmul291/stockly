import { useState, useRef, useEffect, type ReactNode } from "react";
import { useSSEData } from "../../hooks/use-sse-data";
import { SalesVelocityBadge } from "./SalesVelocityBadge";
import { StockOutBadge } from "./StockOutBadge";
import type { ProductDemandForecast } from "../../lib/product-detail.server";

type ForecastPoint = { date: string; stockLevel: number };

type AIPrediction = {
  dynamicVelocity: number;
  velocityMultiplier: number;
  pattern: "steady" | "burst" | "surging" | "declining" | "dormant";
  confidence: "high" | "medium" | "low";
  safetyBufferDays: number;
  predictedStockoutDays: number;
  recommendedReorderQty: number;
  insight: string;
  acceleration?: number;
};


type SeasonalityInfo = {
  isSeasonal: boolean;
  seasonName: string | null;
  activeMonths: number[];
  reason: string;
};

export type ForecastStreamData = {
  history: ForecastPoint[];
  forecast: ForecastPoint[];
  stockOutDate: string | null;
  orderByDate?: string | null;
  leadTimeDays?: number;
  currentQuantity: number;
  avgDailySales: number | null;
  aiPrediction?: AIPrediction | null;
  seasonality?: SeasonalityInfo | null;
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
  const totalCount = history.length + forecast.length - 1;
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

  const combinedPoints = [
    ...historyPoints,
    ...forecastPoints.slice(1),
  ];

  const historyPath = getSmoothSvgPath(historyPoints);
  const forecastPath = getSmoothSvgPath(forecastPoints);

  const historyAreaPath = `${historyPath} L ${historyPoints[historyPoints.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${historyPoints[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;
  const forecastAreaPath = `${forecastPath} L ${forecastPoints[forecastPoints.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${forecastPoints[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

  const todayPoint = historyPoints[historyPoints.length - 1];
  const stockOutIndex = stockOutDate ? forecast.findIndex((p) => p.date === stockOutDate) : -1;
  const stockOutPoint = stockOutIndex >= 0 ? forecastPoints[stockOutIndex] : null;

  const yTicks = [0, Math.round(maxY * 0.33), Math.round(maxY * 0.66), Math.round(maxY)];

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
    <div style={{ position: "relative", width: "100%", overflowX: "auto" }}>
      <div style={{ minWidth: 640 }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          style={{ width: "100%", height: "auto", display: "block", overflow: "visible" }}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id="historyGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#059669" stopOpacity="0.25" />
              <stop offset="100%" stopColor="#059669" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="forecastGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.2" />
              <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.0" />
            </linearGradient>
            <filter id="lineGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="2" stdDeviation="2" floodOpacity="0.12" />
            </filter>
          </defs>

          {/* Background Grid Lines */}
          {yTicks.map((tick) => {
            const y = yScale(tick);
            return (
              <g key={tick}>
                <line x1={PAD_L} y1={y} x2={W - PAD_R} y2={y} stroke="#f1f5f9" strokeWidth={1} />
                <text x={PAD_L - 8} y={y + 3.5} fontSize={9.5} fill="#94a3b8" textAnchor="end" fontWeight={500}>
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Shaded Areas */}
          <path d={historyAreaPath} fill="url(#historyGradient)" />
          <path d={forecastAreaPath} fill="url(#forecastGradient)" />

          {/* Stock-Out Risk Marker */}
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

function PatternPill({ pattern, safetyBuffer }: { pattern?: AIPrediction["pattern"]; safetyBuffer?: number }) {
  if (!pattern || pattern === "steady") {
    return (
      <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 12, background: "#ecfdf5", color: "#065f46", border: "1px solid #a7f3d0" }}>
        🌱 Steady Demand
      </span>
    );
  }
  if (pattern === "burst") {
    return (
      <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 12, background: "#fef3c7", color: "#92400e", border: "1px solid #fde68a" }}>
        ⚡ Intermittent Burst {safetyBuffer ? `(+${safetyBuffer}d buffer)` : ""}
      </span>
    );
  }
  if (pattern === "surging") {
    return (
      <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 12, background: "#e0e7ff", color: "#3730a3", border: "1px solid #c7d2fe" }}>
        🚀 Sales Surging
      </span>
    );
  }
  if (pattern === "declining") {
    return (
      <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 12, background: "#f3f4f6", color: "#4b5563", border: "1px solid #e5e7eb" }}>
        📉 Sales Slowing
      </span>
    );
  }
  return null;
}

export function DemandForecastSection({
  productId,
  demandForecast,
  onForecastLoaded,
}: {
  productId: string;
  demandForecast: ProductDemandForecast | null;
  onForecastLoaded?: (data: ForecastStreamData) => void;
}) {
  const { data, error } = useSSEData<ForecastStreamData>(
    demandForecast ? `/api/product-forecast-stream?productId=${productId}` : null,
  );

  useEffect(() => {
    if (data) {
      onForecastLoaded?.(data);
    }
  }, [data, onForecastLoaded]);

  if (!demandForecast) return null;

  const { avgDailySales, stockOutDays, recommendedQuantity, orderByDate } = demandForecast;
  const ai = data?.aiPrediction;
  const seasonality = data?.seasonality;

  const activeDaysLeft = ai?.predictedStockoutDays ?? stockOutDays;
  const activeLeadTime = data?.leadTimeDays ?? demandForecast.leadTimeDays ?? 7;
  const activeOrderByDate = data?.orderByDate ?? (() => {
    if (activeDaysLeft === null || activeDaysLeft === undefined) return orderByDate;
    const daysUntil = Math.max(0, activeDaysLeft - activeLeadTime);
    const d = new Date();
    d.setDate(d.getDate() + daysUntil);
    return d.toISOString().slice(0, 10);
  })();

  return (
    <div id="demand-forecast" style={{ scrollMarginTop: 16 }}>
      <s-section heading="Demand Forecast">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
          {statCard(
            "Sales Velocity",
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <SalesVelocityBadge unitsPerDay={avgDailySales} />
              {ai && typeof ai.dynamicVelocity === "number" && (avgDailySales == null || Math.abs(ai.dynamicVelocity - avgDailySales) >= 0.05) && (
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 500,
                    color: "#6b7280",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                  }}
                  title="AI forward projected velocity based on recent momentum"
                >
                  AI Projected: <strong>{ai.dynamicVelocity.toFixed(2)}/d</strong>
                </span>
              )}
              {ai?.acceleration !== undefined && Math.abs(ai.acceleration) >= 0.05 && (
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 600,
                    color: ai.acceleration > 0 ? "#15803d" : "#b91c1c",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 2,
                  }}
                  title="Sales acceleration (rate of velocity change in units/day²)"
                >
                  {ai.acceleration > 0 ? "↗ +" : "↘ "}{ai.acceleration.toFixed(2)}/d²
                </span>
              )}
            </div>,
            "⚡",
          )}
          {statCard("Days of Stock Left", <StockOutBadge days={activeDaysLeft} />, "⏳")}
          {statCard("Reorder Target", `${ai?.recommendedReorderQty ?? recommendedQuantity} unit${(ai?.recommendedReorderQty ?? recommendedQuantity) === 1 ? "" : "s"}`, "🎯")}
          {statCard("Order By Date", activeOrderByDate ? formatShortDate(activeOrderByDate) : "—", "📅")}
        </div>

        {/* Stockly Demand Intelligence & Seasonality Banner */}
        {ai && (
          <div
            style={{
              background: "linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%)",
              border: "1px solid #dbeafe",
              borderRadius: 10,
              padding: "12px 16px",
              marginBottom: 16,
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#1e40af", display: "flex", alignItems: "center", gap: 6 }}>
                  <img src="/stockly-ai-logo.png" alt="Stockly" width="18" height="18" style={{ objectFit: "contain" }} />
                  <span>Stockly Demand Intelligence</span>
                </span>
                <PatternPill pattern={ai.pattern} safetyBuffer={ai.safetyBufferDays} />
              </div>


              {seasonality?.isSeasonal && (
                <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 12, background: "#f0fdf4", color: "#166534", border: "1px solid #bbf7d0" }}>
                  ❄️ {seasonality.seasonName ?? "Seasonal"} Protected
                </span>
              )}
            </div>

            <p style={{ margin: 0, fontSize: 12.5, color: "#334155", lineHeight: 1.5 }}>
              💡 <strong>Insight:</strong> {ai.insight}
            </p>
          </div>
        )}

        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: "#374151" }}>Stock Runway &amp; Depletion Forecast</span>
              <span
                title="Shows historical inventory levels and projects future stock runway until depletion based on daily sales velocity."
                style={{ cursor: "help", color: "#9ca3af", fontSize: 13 }}
              >
                ⓘ
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 11, color: "#64748b" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#059669", display: "inline-block" }} />
                <span>Past Stock Level</span>
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#4f46e5", display: "inline-block" }} />
                <span>Projected Runway</span>
              </span>
            </div>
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
