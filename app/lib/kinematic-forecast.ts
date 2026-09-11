/**
 * Kinematic Demand Forecasting Engine
 *
 * Implements discrete Newtonian Calculus (First Derivative Velocity, Second Derivative Acceleration)
 * combined with Weighted Moving Average (WMA) and Viscous Friction Damping for inventory demand prediction.
 *
 * Client- and Server-safe (Pure TypeScript, Zero external dependencies, Zero API tokens).
 */

export type DemandPattern = "steady" | "burst" | "surging" | "declining" | "dormant";

export type KinematicMetrics = {
  /** Baseline 30-day simple moving average velocity (units/day) */
  baselineVelocity: number;
  /** Recent 7-day velocity (units/day) - 1st derivative short-term */
  recentVelocity: number;
  /** Prior 14-day velocity (units/day) - 1st derivative baseline comparison */
  priorVelocity: number;
  /**
   * Sales Acceleration (2nd derivative dv/dt) in units / day^2.
   * Positive = demand speeding up (surge / viral).
   * Negative = demand cooling down (post-trend / dying).
   */
  acceleration: number;
  /**
   * Effective forward-looking dynamic velocity across replenishment horizon (units/day).
   * Factored by kinematic acceleration and viscous market damping.
   */
  dynamicVelocity: number;
  /** Multiplier of dynamic velocity relative to baseline (e.g. 1.35x) */
  velocityMultiplier: number;
  /** Classified demand pattern based on derivative thresholds and duty cycle */
  pattern: DemandPattern;
  /** Confidence score based on data density and consistency */
  confidence: "high" | "medium" | "low";
  /** Recommended buffer days added to supplier lead time */
  safetyBufferDays: number;
  /** Predicted days until stock reaches zero under kinematic depletion */
  predictedStockoutDays: number;
  /** Suggested reorder quantity to cover lead time + safety buffer */
  recommendedReorderQty: number;
  /** Executive mathematical insight summarizing velocity and acceleration */
  insight: string;
};

export type DepletionPoint = {
  date: string;
  stockLevel: number;
};

// Physics viscous damping factor (simulates consumer market saturation and sales friction)
const DAMPING_COEFFICIENT = 0.82;

/**
 * Computes kinematic velocity, acceleration, and forward projections from daily sales.
 *
 * @param dailySales 30-day array of daily sales (oldest first, today last).
 * @param currentStock Current available quantity of the product/variant.
 * @param leadTimeDays Supplier replenishment lead time in days (defaults to 7).
 * @param effectiveThreshold Low stock reorder threshold buffer (defaults to 5).
 */
export function computeKinematicMetrics(
  dailySales: number[],
  currentStock: number,
  leadTimeDays = 7,
  effectiveThreshold = 5,
): KinematicMetrics {
  const sales = dailySales.length > 0 ? dailySales : [0];
  const totalUnits = sales.reduce((sum, n) => sum + Math.max(0, n), 0);
  const nonZeroDays = sales.filter((n) => n > 0);
  const activeDayCount = nonZeroDays.length;
  const daysCount = Math.max(1, sales.length);

  // 1. DORMANT STATE: Zero sales across entire window
  if (totalUnits === 0 || activeDayCount === 0) {
    const isOutOfStock = currentStock <= 0;
    return {
      baselineVelocity: 0,
      recentVelocity: 0,
      priorVelocity: 0,
      acceleration: 0,
      dynamicVelocity: 0,
      velocityMultiplier: 1.0,
      pattern: "dormant",
      confidence: "high",
      safetyBufferDays: 0,
      predictedStockoutDays: isOutOfStock ? 0 : 999,
      recommendedReorderQty: isOutOfStock ? Math.max(1, effectiveThreshold) : 0,
      insight: "Zero sales recorded over the past 30 days. No automatic velocity detected.",
    };
  }

  // 2. DISCRETE CALCULUS DERIVATIVES
  // Baseline: v_30 = totalUnits / days
  const baselineVelocity = Math.round((totalUnits / daysCount) * 100) / 100;

  // Recent 7-day window (t in [daysCount - 7, daysCount - 1])
  const recentDays = sales.slice(-7);
  const recentUnits = recentDays.reduce((sum, n) => sum + Math.max(0, n), 0);
  const recentVelocity = Math.round((recentUnits / Math.max(1, recentDays.length)) * 100) / 100;

  // Prior 14-day window (preceding the last 7 days)
  const priorSliceStart = Math.max(0, daysCount - 21);
  const priorSliceEnd = Math.max(0, daysCount - 7);
  const priorDays = sales.slice(priorSliceStart, priorSliceEnd);
  const priorUnits = priorDays.reduce((sum, n) => sum + Math.max(0, n), 0);
  const priorVelocity = Math.round((priorUnits / Math.max(1, priorDays.length)) * 100) / 100;

  // First Derivative Delta (dv)
  const deltaV = recentVelocity - priorVelocity;

  // Time delta between the center of prior window (~14d ago) and recent window (~3.5d ago)
  // deltaT = 14 - 3.5 = 10.5 days
  const deltaT = 10.5;

  // Second Derivative (Acceleration: a = dv / dt) in units/day^2
  const rawAcceleration = deltaV / deltaT;
  const acceleration = Math.round(rawAcceleration * 1000) / 1000;

  // Duty cycle (percentage of days with active sales) - Croston heuristic
  const dutyCycle = activeDayCount / daysCount;

  // 3. PATTERN CLASSIFICATION
  let pattern: DemandPattern = "steady";
  let safetyBufferDays = 0;
  let insight = "Demand velocity is stable with steady sales momentum.";

  if (dutyCycle < 0.60 && activeDayCount >= 2) {
    pattern = "burst";
    // For bursty/intermittent sales, add safety buffer proportional to lead time
    safetyBufferDays = Math.max(2, Math.ceil(leadTimeDays * 0.3));
    insight = `Intermittent burst pattern detected (${activeDayCount}/30 active days). Added +${safetyBufferDays}d safety buffer for lead time protection.`;
  } else if (acceleration >= 0.12 || (recentVelocity > priorVelocity * 1.35 && recentUnits >= 5)) {
    pattern = "surging";
    const surgePercent = Math.round(((recentVelocity / Math.max(0.1, priorVelocity)) - 1) * 100);
    safetyBufferDays = Math.max(1, Math.ceil(leadTimeDays * 0.2));
    const accelDisplay = acceleration > 0 ? `+${acceleration.toFixed(2)}` : acceleration.toFixed(2);
    insight = `Sales surging (${accelDisplay} units/day² acceleration, +${surgePercent}% vs prior weeks). Early replenishment advised.`;
  } else if (acceleration <= -0.12 || (priorVelocity > recentVelocity * 1.4 && priorUnits >= 5)) {
    pattern = "declining";
    const dropPercent = Math.round((1 - (recentVelocity / Math.max(0.1, priorVelocity))) * 100);
    safetyBufferDays = 0;
    insight = `Sales velocity decelerating (${acceleration.toFixed(2)} units/day², -${dropPercent}% vs prior weeks). Reorder target trimmed to prevent overstock.`;
  }

  // 4. KINEMATIC FORWARD PROJECTION WITH VISCOUS DAMPING
  // v_projected(k) = max(0, v_recent + a * k * gamma^k)
  const horizon = Math.max(1, leadTimeDays);
  let totalProjectedDemand = 0;

  for (let k = 1; k <= horizon; k++) {
    const dampedAccelContribution = rawAcceleration * k * Math.pow(DAMPING_COEFFICIENT, k);
    const dayVelocity = Math.max(0.01, recentVelocity + dampedAccelContribution);
    totalProjectedDemand += dayVelocity;
  }

  const forwardAvgVelocity = totalProjectedDemand / horizon;

  // Guardrail: Dynamic velocity should stay within realistic bounds relative to baseline
  // Minimum: 15% of baseline (unless zero), Maximum: 2.5x of baseline (prevent runaway)
  const minBound = Math.max(0.01, baselineVelocity * 0.2);
  const maxBound = Math.max(0.1, baselineVelocity * 2.5);
  const boundedDynamicVelocity = Math.min(maxBound, Math.max(minBound, forwardAvgVelocity));
  const dynamicVelocity = Math.round(boundedDynamicVelocity * 100) / 100;

  const velocityMultiplier = baselineVelocity > 0
    ? Math.round((dynamicVelocity / baselineVelocity) * 100) / 100
    : 1.0;

  // 5. RUNOUT DAYS & REORDER TARGETS
  const predictedStockoutDays = currentStock <= 0
    ? 0
    : Math.min(999, Math.ceil(currentStock / Math.max(0.01, dynamicVelocity)));

  const totalCoverDays = leadTimeDays + safetyBufferDays;
  const targetInventory = Math.ceil(dynamicVelocity * totalCoverDays) + effectiveThreshold;
  const recommendedReorderQty = Math.max(0, targetInventory - currentStock);

  const confidence: KinematicMetrics["confidence"] = activeDayCount >= 15 ? "high" : activeDayCount >= 5 ? "medium" : "low";

  return {
    baselineVelocity,
    recentVelocity,
    priorVelocity,
    acceleration,
    dynamicVelocity,
    velocityMultiplier,
    pattern,
    confidence,
    safetyBufferDays,
    predictedStockoutDays,
    recommendedReorderQty,
    insight,
  };
}

/**
 * Generates day-by-day kinematic depletion curve starting today, evaluating the
 * discrete integral S(t) = S_0 - sum(v_projected(j)).
 *
 * Produces a realistic curve on charts: steepening downwards for surging sales,
 * and flattening out smoothly for decelerating sales.
 */
export function generateKinematicDepletionCurve(
  currentStock: number,
  metrics: KinematicMetrics,
  maxDays = 60,
  startDateStr?: string,
): { forecast: DepletionPoint[]; stockOutDate: string | null } {
  const today = startDateStr ? new Date(`${startDateStr}T00:00:00Z`) : new Date();
  const todayIso = today.toISOString().slice(0, 10);

  if (metrics.dynamicVelocity <= 0 || currentStock <= 0) {
    return {
      forecast: [
        { date: todayIso, stockLevel: Math.max(0, currentStock) },
      ],
      stockOutDate: currentStock <= 0 ? todayIso : null,
    };
  }

  const forecast: DepletionPoint[] = [];
  let currentLevel = currentStock;
  let stockOutDate: string | null = null;

  // Start with today's level
  forecast.push({ date: todayIso, stockLevel: Math.max(0, Math.round(currentLevel)) });

  for (let day = 1; day <= maxDays; day++) {
    // Discrete day velocity with damping
    const dampedAccel = metrics.acceleration * day * Math.pow(DAMPING_COEFFICIENT, day);
    const dayDemand = Math.max(0.01, metrics.recentVelocity + dampedAccel);

    currentLevel = Math.max(0, currentLevel - dayDemand);

    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() + day);
    const dateStr = d.toISOString().slice(0, 10);

    forecast.push({ date: dateStr, stockLevel: Math.round(currentLevel * 10) / 10 });

    if (currentLevel <= 0) {
      stockOutDate = dateStr;
      break;
    }
  }

  return { forecast, stockOutDate };
}
