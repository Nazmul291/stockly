export type LandedCostAllocationMethod = "value" | "quantity";

export interface LandedCostInputLine {
  id: string;
  quantityOrdered: number;
  unitCost: number | null;
}

export interface LandedCostCalculatedLine {
  id: string;
  quantityOrdered: number;
  unitCost: number;
  allocatedLandedCost: number;
  landedUnitCost: number;
}

export interface LandedCostExtraCharges {
  shippingCost?: number | null;
  customsDuty?: number | null;
  otherFees?: number | null;
}

/**
 * Calculates landed cost distribution across purchase order line items.
 *
 * @param lines Array of line items with quantityOrdered and unitCost
 * @param extraCharges Shipping, customs/tariffs, and handling fees
 * @param method 'value' (proportional to item spend) or 'quantity' (per unit)
 */
export function calculateLandedCostAllocation(
  lines: LandedCostInputLine[],
  extraCharges: LandedCostExtraCharges,
  method: LandedCostAllocationMethod = "value",
): {
  totalExtraCost: number;
  totalSubtotal: number;
  totalUnits: number;
  allocatedLines: LandedCostCalculatedLine[];
} {
  const totalExtraCost = Math.max(
    0,
    (extraCharges.shippingCost || 0) +
      (extraCharges.customsDuty || 0) +
      (extraCharges.otherFees || 0),
  );

  const cleanLines = lines.map((l) => ({
    id: l.id,
    quantityOrdered: Math.max(1, l.quantityOrdered),
    unitCost: Math.max(0, l.unitCost ?? 0),
  }));

  const totalUnits = cleanLines.reduce((sum, l) => sum + l.quantityOrdered, 0);
  const totalSubtotal = cleanLines.reduce(
    (sum, l) => sum + l.quantityOrdered * l.unitCost,
    0,
  );

  if (cleanLines.length === 0 || totalExtraCost === 0) {
    return {
      totalExtraCost,
      totalSubtotal,
      totalUnits,
      allocatedLines: cleanLines.map((l) => ({
        id: l.id,
        quantityOrdered: l.quantityOrdered,
        unitCost: l.unitCost,
        allocatedLandedCost: 0,
        landedUnitCost: l.unitCost,
      })),
    };
  }

  let runningAllocated = 0;
  const allocatedLines: LandedCostCalculatedLine[] = [];

  for (let i = 0; i < cleanLines.length; i++) {
    const line = cleanLines[i];
    const isLast = i === cleanLines.length - 1;

    let lineShare = 0;
    if (isLast) {
      // Absorb any rounding fraction on the final line
      lineShare = Math.max(0, Math.round((totalExtraCost - runningAllocated) * 100) / 100);
    } else if (method === "quantity" && totalUnits > 0) {
      lineShare = Math.round(((totalExtraCost * line.quantityOrdered) / totalUnits) * 100) / 100;
    } else if (method === "value" && totalSubtotal > 0) {
      const lineSubtotal = line.quantityOrdered * line.unitCost;
      lineShare = Math.round(((totalExtraCost * lineSubtotal) / totalSubtotal) * 100) / 100;
    } else if (totalUnits > 0) {
      lineShare = Math.round(((totalExtraCost * line.quantityOrdered) / totalUnits) * 100) / 100;
    }

    runningAllocated += lineShare;
    const extraPerUnit = lineShare / line.quantityOrdered;
    const landedUnitCost = Math.round((line.unitCost + extraPerUnit) * 100) / 100;

    allocatedLines.push({
      id: line.id,
      quantityOrdered: line.quantityOrdered,
      unitCost: line.unitCost,
      allocatedLandedCost: lineShare,
      landedUnitCost,
    });
  }

  return {
    totalExtraCost,
    totalSubtotal,
    totalUnits,
    allocatedLines,
  };
}
