/**
 * Robust CSV parser and smart header mapper for Purchase Order imports.
 * Handles comma/semicolon/tab delimiters, quoted fields with newlines,
 * escaped quotes, and UTF-8 Byte Order Marks (BOM).
 */

export type CsvParsedRow = Record<string, string>;

export type CsvParseResult = {
  headers: string[];
  rows: CsvParsedRow[];
  totalRows: number;
};

export type CsvFieldMapping = {
  sku: string | null;
  barcode: string | null;
  title: string | null;
  quantity: string | null;
  unitCost: string | null;
  location: string | null;
  vendor?: string | null;
  tags?: string | null;
};

export function parseCsvString(csvText: string): CsvParseResult {
  // Strip UTF-8 BOM if present
  const cleanText = csvText.replace(/^\uFEFF/, "");

  // Detect delimiter: analyze first line
  const firstLine = cleanText.split(/\r?\n/)[0] || "";
  const delimiter = detectDelimiter(firstLine);

  const rawRows = tokenizeCsv(cleanText, delimiter);
  if (rawRows.length === 0) {
    return { headers: [], rows: [], totalRows: 0 };
  }

  // First non-empty row is headers
  const headerRowIndex = rawRows.findIndex((row) => row.some((cell) => cell.trim().length > 0));
  if (headerRowIndex === -1) {
    return { headers: [], rows: [], totalRows: 0 };
  }

  const headers = rawRows[headerRowIndex].map((h) => h.trim());
  const dataRows = rawRows.slice(headerRowIndex + 1);

  const rows: CsvParsedRow[] = [];
  for (const dataRow of dataRows) {
    // Skip empty lines
    if (!dataRow.some((cell) => cell.trim().length > 0)) continue;

    const rowObj: CsvParsedRow = {};
    for (let i = 0; i < headers.length; i++) {
      const header = headers[i];
      if (!header) continue;
      rowObj[header] = (dataRow[i] ?? "").trim();
    }
    rows.push(rowObj);
  }

  return {
    headers,
    rows,
    totalRows: rows.length,
  };
}

function detectDelimiter(headerLine: string): string {
  const commas = (headerLine.match(/,/g) || []).length;
  const semicolons = (headerLine.match(/;/g) || []).length;
  const tabs = (headerLine.match(/\t/g) || []).length;

  if (tabs > commas && tabs > semicolons) return "\t";
  if (semicolons > commas && semicolons > tabs) return ";";
  return ",";
}

function tokenizeCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let insideQuote = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (insideQuote && nextChar === '"') {
        // Escaped quote: "" -> "
        currentCell += '"';
        i++;
      } else {
        // Toggle quote state
        insideQuote = !insideQuote;
      }
    } else if (char === delimiter && !insideQuote) {
      // Cell boundary
      currentRow.push(currentCell);
      currentCell = "";
    } else if ((char === "\r" || char === "\n") && !insideQuote) {
      // Line boundary
      currentRow.push(currentCell);
      currentCell = "";
      if (currentRow.length > 0) {
        rows.push(currentRow);
        currentRow = [];
      }
      if (char === "\r" && nextChar === "\n") {
        i++; // skip \n in CRLF
      }
    } else {
      currentCell += char;
    }
  }

  // Push lingering cell/row
  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Heuristic auto-detection for standard purchase order column headers.
 */
export function autoDetectFieldMappings(headers: string[]): CsvFieldMapping {
  const normalized = headers.map((h) => ({
    original: h,
    norm: h.toLowerCase().replace(/[^a-z0-9]/g, ""),
  }));

  const findMatch = (patterns: string[]): string | null => {
    for (const pat of patterns) {
      const found = normalized.find((item) => item.norm === pat || item.norm.includes(pat));
      if (found) return found.original;
    }
    return null;
  };

  return {
    sku: findMatch(["sku", "variantsku", "itemcode", "productcode", "code", "item#", "model"]),
    barcode: findMatch(["barcode", "upc", "ean", "isbn"]),
    title: findMatch(["title", "producttitle", "productname", "itemname", "name", "description", "product"]),
    quantity: findMatch(["quantity", "qty", "orderqty", "units", "count", "orderquantity", "ordered"]),
    unitCost: findMatch(["unitcost", "cost", "price", "suppliercost", "supplierprice", "rate", "costperitem"]),
    location: findMatch(["location", "locationname", "destination", "warehouse", "shipto"]),
    vendor: findMatch(["vendor", "brand", "manufacturer", "supplier"]),
    tags: findMatch(["tags", "tag", "category", "collection"]),
  };
}

/**
 * Sanitizes numeric string (handles "$12.50", "€10,99", "1,000", etc.)
 */
export function parseNumericValue(value: string | undefined | null, defaultValue = 0): number {
  if (!value) return defaultValue;
  const clean = value.replace(/[^0-9.-]/g, "");
  const num = parseFloat(clean);
  return Number.isNaN(num) ? defaultValue : num;
}
