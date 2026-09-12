/**
 * Pure TypeScript Code-128 (Subset B) Vector Barcode SVG Generator
 * 
 * Generates crisp, resolution-independent SVG barcodes suitable for
 * thermal label printers (Zebra, Dymo, Rollo) and standard sheet printing (Avery 5160).
 * Zero external dependencies.
 */

// Code 128 patterns: 107 symbols.
// Each symbol string defines the widths of 3 bars and 3 spaces (alternating bar, space, bar, space, bar, space)
// Total modules per symbol = 11 (except Stop symbol 106 which has 13 modules).
const CODE128_PATTERNS: string[] = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213", // 0-9
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132", // 10-19
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211", // 20-29
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313", // 30-39
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331", // 40-49
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111", // 50-59
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214", // 60-69
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111", // 70-79
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141", // 80-89
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141", // 90-99
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112"                                   // 100-106 (106 is STOP: 7 elements)
];

const START_CODE_B = 104;
const STOP_CODE = 106;

export interface BarcodeSvgOptions {
  height?: number;       // Bar height in pixels / units (default: 44)
  barWidth?: number;     // Width of single module bar (default: 1.5)
  quietZone?: number;    // Padding in modules on left/right (default: 10)
  includeText?: boolean; // Whether to render human-readable text below (default: true)
  fontSize?: number;     // Font size for human-readable text (default: 11)
  className?: string;    // Optional CSS class name
}

/**
 * Encodes text into Code 128 (Subset B) modules (array of 1s and 0s)
 */
export function encodeCode128B(rawText: string): number[] {
  // Sanitize text: Keep ASCII characters between 32 and 126
  const clean = (rawText || "STOCKLY")
    .split("")
    .filter((c) => {
      const code = c.charCodeAt(0);
      return code >= 32 && code <= 126;
    })
    .join("");

  const text = clean.length > 0 ? clean : "STOCKLY";

  const symbolIndices: number[] = [START_CODE_B];
  let checksum = START_CODE_B;

  for (let i = 0; i < text.length; i++) {
    const charCode = text.charCodeAt(i);
    const symbolIdx = charCode - 32; // Code 128 B maps ASCII 32-126 to symbol indices 0-94
    symbolIndices.push(symbolIdx);
    checksum += symbolIdx * (i + 1);
  }

  const checksumSymbol = checksum % 103;
  symbolIndices.push(checksumSymbol);
  symbolIndices.push(STOP_CODE);

  // Convert symbol indices to binary module string (1 = bar, 0 = space)
  const modules: number[] = [];

  for (const idx of symbolIndices) {
    const pattern = CODE128_PATTERNS[idx];
    if (!pattern) continue;

    let isBar = true;
    for (let p = 0; p < pattern.length; p++) {
      const width = parseInt(pattern[p], 10);
      for (let w = 0; w < width; w++) {
        modules.push(isBar ? 1 : 0);
      }
      isBar = !isBar;
    }
  }

  return modules;
}

/**
 * Generates an SVG string representation of a Code-128 barcode
 */
export function generateCode128Svg(
  text: string,
  options: BarcodeSvgOptions = {}
): string {
  const height = options.height ?? 44;
  const barWidth = options.barWidth ?? 1.5;
  const quietZoneModules = options.quietZone ?? 10;
  const includeText = options.includeText ?? true;
  const fontSize = options.fontSize ?? 11;

  const modules = encodeCode128B(text);
  const totalBarcodeModules = modules.length;
  const totalModules = totalBarcodeModules + quietZoneModules * 2;
  const totalWidth = totalModules * barWidth;
  const textHeight = includeText ? fontSize + 4 : 0;
  const totalHeight = height + textHeight;

  // Build SVG rects by coalescing contiguous 1s into single rectangles for compact SVG
  const rects: string[] = [];
  let currentRunStart: number | null = null;

  for (let i = 0; i < modules.length; i++) {
    const bit = modules[i];
    if (bit === 1) {
      if (currentRunStart === null) currentRunStart = i;
    } else {
      if (currentRunStart !== null) {
        const x = (quietZoneModules + currentRunStart) * barWidth;
        const w = (i - currentRunStart) * barWidth;
        rects.push(`<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}" fill="#000000" />`);
        currentRunStart = null;
      }
    }
  }

  if (currentRunStart !== null) {
    const x = (quietZoneModules + currentRunStart) * barWidth;
    const w = (modules.length - currentRunStart) * barWidth;
    rects.push(`<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}" fill="#000000" />`);
  }

  const textElement = includeText
    ? `<text x="${(totalWidth / 2).toFixed(2)}" y="${(height + fontSize + 2).toFixed(2)}" text-anchor="middle" font-family="monospace, 'Courier New', Courier" font-size="${fontSize}" font-weight="600" fill="#111827" letter-spacing="1">${escapeXml(text)}</text>`
    : "";

  return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth.toFixed(2)} ${totalHeight.toFixed(2)}" width="100%" height="${totalHeight}" style="display: block; margin: 0 auto; max-width: ${totalWidth.toFixed(2)}px;">
  ${rects.join("\n  ")}
  ${textElement}
</svg>`.trim();
}

function escapeXml(unsafe: string): string {
  return unsafe.replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case "<": return "&lt;";
      case ">": return "&gt;";
      case "&": return "&amp;";
      case "'": return "&apos;";
      case '"': return "&quot;";
      default: return c;
    }
  });
}
