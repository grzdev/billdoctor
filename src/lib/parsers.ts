import type { BillLineItem } from "../types/bill";

// ── Shared parsing helpers ───────────────────────────────────────────────

const CPT_CODE_PATTERN = /^(?:\d{5}|[A-Z]\d{4})$/;

/**
 * Convert a currency-ish string to integer cents.
 * Strips "$", commas, and whitespace, then rounds Number(value) * 100.
 * Returns null when the cell is not a valid finite number.
 */
function parseCents(raw: string): number | null {
  let cleaned = raw.trim().replace(/[$,\s]/g, "");
  if (cleaned.length === 0) {
    return null;
  }

  // Support accounting-style negatives such as "($125.00)".
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    cleaned = `-${cleaned.slice(1, -1)}`;
  }

  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
    return null;
  }

  const value = Number(cleaned);
  if (!Number.isFinite(value)) {
    return null;
  }

  return Math.round(value * 100);
}

/** Normalize YYYY-MM-DD and MM/DD/YYYY (or M/D/YYYY) to ISO YYYY-MM-DD. */
function normalizeDate(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }

  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const [, year, month, day] = isoMatch;
    return `${year}-${(month ?? "").padStart(2, "0")}-${(day ?? "").padStart(2, "0")}`;
  }

  const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slashMatch) {
    const [, month, day, year] = slashMatch;
    return `${year}-${(month ?? "").padStart(2, "0")}-${(day ?? "").padStart(2, "0")}`;
  }

  return trimmed;
}

function extractCptCode(raw: string): string | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "").toUpperCase();
  if (CPT_CODE_PATTERN.test(trimmed)) {
    return trimmed;
  }

  const match = /\b(\d{5}|[A-Z]\d{4})\b/.exec(trimmed);
  return match?.[1] ?? null;
}

function parseModifiers(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === "-" || trimmed === "—") {
    return [];
  }

  return trimmed
    .split(/[,\s;/|]+/)
    .map((part) => part.trim().replace(/^[-–—]+/, "").toUpperCase())
    .filter((part) => part.length > 0);
}

function parseQuantity(raw: string): number {
  const cleaned = raw.trim().replace(/[,\s]/g, "");
  if (cleaned.length === 0) {
    return 1;
  }

  const match = /-?\d+(?:\.\d+)?/.exec(cleaned);
  if (!match) {
    return 1;
  }

  const value = Number(match[0]);
  if (!Number.isFinite(value) || value <= 0) {
    return 1;
  }

  return Math.max(1, Math.round(value));
}

// ── CSV / TSV itemized-bill parser ───────────────────────────────────────

type ColumnKey =
  | "serviceDate"
  | "cptCode"
  | "modifiers"
  | "description"
  | "quantity"
  | "billed";

const HEADER_ALIASES: Record<ColumnKey, readonly string[]> = {
  serviceDate: [
    "date",
    "service date",
    "service dt",
    "date of service",
    "dos",
    "dos date",
    "visit date",
    "transaction date",
  ],
  cptCode: [
    "cpt",
    "cpt code",
    "cpt hcpcs",
    "hcpcs",
    "hcpcs code",
    "code",
    "item code",
    "procedure code",
    "service code",
    "billing code",
  ],
  modifiers: [
    "modifier",
    "modifiers",
    "mod",
    "mods",
    "modifier code",
    "modifier s",
  ],
  description: [
    "description",
    "desc",
    "service description",
    "charge description",
    "procedure description",
    "item description",
    "item",
    "service",
    "details",
  ],
  quantity: [
    "qty",
    "quantity",
    "units",
    "unit",
    "count",
    "number of units",
    "service units",
  ],
  billed: [
    "amount",
    "charge",
    "charges",
    "billed",
    "billed amount",
    "billed charge",
    "charge amount",
    "amount billed",
    "total",
    "total charge",
    "line total",
    "line charge",
    "extended charge",
    "extended amount",
    "price",
    "cost",
  ],
};

function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .replace(/\([^)]*\)/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findColumn(normalizedHeaders: readonly string[], key: ColumnKey): number {
  const aliases = HEADER_ALIASES[key];

  // Exact normalized alias first.
  for (let index = 0; index < normalizedHeaders.length; index += 1) {
    const header = normalizedHeaders[index] ?? "";
    if (aliases.includes(header)) {
      return index;
    }
  }

  // Tolerant fallbacks for decorated headers (e.g. "Billed Amount USD").
  for (let index = 0; index < normalizedHeaders.length; index += 1) {
    const header = normalizedHeaders[index] ?? "";
    if (header.length === 0) {
      continue;
    }

    if (key === "serviceDate" && header.includes("date")) {
      return index;
    }
    if (
      key === "cptCode" &&
      (header.includes("cpt") ||
        header.includes("hcpcs") ||
        header.includes("procedure code") ||
        header.includes("billing code"))
    ) {
      return index;
    }
    if (key === "modifiers" && header.includes("modif")) {
      return index;
    }
    if (
      key === "description" &&
      (header.includes("desc") || header.includes("description"))
    ) {
      return index;
    }
    if (
      key === "quantity" &&
      (header.includes("qty") ||
        header.includes("quantity") ||
        header === "units" ||
        header === "unit" ||
        header.includes("units"))
    ) {
      return index;
    }
    if (
      key === "billed" &&
      (header.includes("amount") ||
        header.includes("charge") ||
        header.includes("billed") ||
        header.includes("price") ||
        header.includes("cost") ||
        header.includes("total"))
    ) {
      return index;
    }
  }

  return -1;
}

function detectDelimiter(text: string): "," | "\t" {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  let commas = 0;
  let tabs = 0;
  let inQuotes = false;

  for (let index = 0; index < firstLine.length; index += 1) {
    const char = firstLine[index];
    if (char === '"') {
      if (inQuotes && firstLine[index + 1] === '"') {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (char === ",") {
        commas += 1;
      } else if (char === "\t") {
        tabs += 1;
      }
    }
  }

  return tabs > commas ? "\t" : ",";
}

/** RFC-4180-style row parser with quote escaping and embedded newlines. */
function parseDelimitedRows(text: string, delimiter: "," | "\t"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char ?? "";
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char ?? "";
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ""));
}

/**
 * If an unquoted comma inside a dollar amount split one logical cell into
 * several cells (e.g. "$1,650.00" -> "$1" | "650.00"), merge the fragments
 * back into the amount column when the merged text parses as a valid amount.
 */
function fitRowToHeaders(
  row: string[],
  headerCount: number,
  billedIndex: number,
): string[] {
  if (row.length <= headerCount) {
    return row;
  }

  const extraCells = row.length - headerCount;
  if (billedIndex < 0 || billedIndex + extraCells >= row.length) {
    return row;
  }

  const mergedAmount = row
    .slice(billedIndex, billedIndex + extraCells + 1)
    .join("");

  if (parseCents(mergedAmount) === null) {
    return row;
  }

  return [
    ...row.slice(0, billedIndex),
    mergedAmount,
    ...row.slice(billedIndex + extraCells + 1),
  ];
}

interface CsvStructure {
  rows: string[][];
  headerRowIndex: number;
  headerCount: number;
  columns: Record<ColumnKey, number>;
}

function locateCsvStructure(
  text: string,
  delimiter: "," | "\t",
): CsvStructure | null {
  const rows = parseDelimitedRows(text, delimiter);

  for (let index = 0; index < rows.length; index += 1) {
    const candidate = rows[index];
    if (!candidate) {
      continue;
    }

    const normalized = candidate.map(normalizeHeader);
    const columns: Record<ColumnKey, number> = {
      serviceDate: findColumn(normalized, "serviceDate"),
      cptCode: findColumn(normalized, "cptCode"),
      modifiers: findColumn(normalized, "modifiers"),
      description: findColumn(normalized, "description"),
      quantity: findColumn(normalized, "quantity"),
      billed: findColumn(normalized, "billed"),
    };

    if (
      candidate.length >= 2 &&
      columns.cptCode >= 0 &&
      columns.billed >= 0 &&
      columns.cptCode !== columns.billed
    ) {
      return {
        rows,
        headerRowIndex: index,
        headerCount: candidate.length,
        columns,
      };
    }
  }

  return null;
}

/**
 * Parse a comma- or tab-separated itemized bill with flexible headers.
 * Recognizes date/DOS, CPT/code/HCPCS, modifier(s), description, qty/units,
 * and amount/charge/billed columns. Returns exact integer-cent line items.
 */
export function parseCsvBill(csvText: string): BillLineItem[] {
  const text = csvText.replace(/^\uFEFF/, "");
  if (text.trim().length === 0) {
    return [];
  }

  const preferredDelimiter = detectDelimiter(text);
  const fallbackDelimiter: "," | "\t" =
    preferredDelimiter === "," ? "\t" : ",";
  const structure =
    locateCsvStructure(text, preferredDelimiter) ??
    locateCsvStructure(text, fallbackDelimiter);

  if (!structure) {
    return [];
  }

  const { rows, headerRowIndex, headerCount, columns } = structure;

  const cellAt = (row: readonly string[], columnIndex: number): string => {
    if (columnIndex < 0 || columnIndex >= row.length) {
      return "";
    }
    return row[columnIndex] ?? "";
  };

  const items: BillLineItem[] = [];

  for (let rowIndex = headerRowIndex + 1; rowIndex < rows.length; rowIndex += 1) {
    const rawRow = rows[rowIndex];
    if (!rawRow) {
      continue;
    }

    const row = fitRowToHeaders(rawRow, headerCount, columns.billed);

    const cptCode = extractCptCode(cellAt(row, columns.cptCode));
    if (!cptCode) {
      continue;
    }

    const billedCents = parseCents(cellAt(row, columns.billed));
    if (billedCents === null) {
      continue;
    }

    const description = cellAt(row, columns.description).trim();
    const modifiers = parseModifiers(cellAt(row, columns.modifiers));
    const quantity = parseQuantity(cellAt(row, columns.quantity));
    const serviceDate = normalizeDate(cellAt(row, columns.serviceDate));

    items.push({
      id: `csv-${items.length + 1}`,
      serviceDate,
      cptCode,
      modifiers,
      description: description.length > 0 ? description : "Itemized charge",
      quantity,
      billedCents,
    });
  }

  return items;
}

// ── Raw itemized-text parser ─────────────────────────────────────────────

const RAW_CODE_PATTERN = /\b([0-9]{5}|[A-Z][0-9]{4})\b/i;
const RAW_DATE_PATTERN =
  /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/;
const RAW_AMOUNT_PATTERN =
  /(?:^|[^\d,])(\$?\d[\d,]*\.\d{2})(?!\d)/;

/**
 * Extract line items from pasted or PDF-extracted itemized bill text.
 * A parseable line contains a 5-character CPT/HCPCS code and a dollar amount
 * with two decimal places; a date and description are captured when present.
 */
export function parseRawBillText(rawText: string): BillLineItem[] {
  const items: BillLineItem[] = [];
  const lines = rawText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine
      .replace(/^\s*(?:[-*•]+|\d+[.)])\s+/, "")
      .trim();

    if (line.length === 0) {
      continue;
    }

    // Summary rows can contain a CPT reference and a total; they are not line items.
    if (/^(?:grand\s+total|total|subtotal|sub-total|balance(?:\s+due)?|amount\s+due)\b/i.test(line)) {
      continue;
    }

    const codeMatch = RAW_CODE_PATTERN.exec(line);
    if (!codeMatch?.[1]) {
      continue;
    }

    const amountMatch = RAW_AMOUNT_PATTERN.exec(line);
    if (!amountMatch?.[1]) {
      continue;
    }

    const billedCents = parseCents(amountMatch[1]);
    if (billedCents === null) {
      continue;
    }

    const dateMatch = RAW_DATE_PATTERN.exec(line);
    const serviceDate = dateMatch?.[1] ? normalizeDate(dateMatch[1]) : "";

    let description = line;
    if (dateMatch?.[0]) {
      description = description.replace(dateMatch[0], " ");
    }
    description = description.replace(codeMatch[0], " ");
    description = description.replace(amountMatch[1], " ");
    description = description
      .replace(/\b(?:qty|quantity)\s*[:=]?\s*\d+\b/gi, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s\-–—|:;,]+|[\s\-–—|:;,]+$/g, "")
      .trim();

    if (description.length === 0) {
      description = `CPT ${codeMatch[1].toUpperCase()}`;
    }

    items.push({
      id: `raw-${items.length + 1}`,
      serviceDate,
      cptCode: codeMatch[1].toUpperCase(),
      modifiers: [],
      description,
      quantity: 1,
      billedCents,
    });
  }

  return items;
}

// ── Client-side PDF text extraction ──────────────────────────────────────

/**
 * Extract selectable text from a PDF entirely in the browser using pdfjs-dist.
 * The worker is resolved through Vite's asset pipeline so it works in both
 * `vite dev` and the production build.
 */
export async function extractTextFromPdf(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });

  try {
    const pdf = await loadingTask.promise;
    const pageTexts: string[] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();

      let pageText = "";
      for (const item of content.items) {
        if (!("str" in item)) {
          continue;
        }
        pageText += item.str;
        pageText += item.hasEOL ? "\n" : " ";
      }

      pageTexts.push(
        pageText
          .replace(/[ \t]+\n/g, "\n")
          .replace(/[ \t]{2,}/g, " ")
          .trim(),
      );
    }

    return pageTexts.join("\n\n");
  } finally {
    await loadingTask.destroy();
  }
}
