import type { BillLineItem } from "../types/bill";

// ── Parser result types ──────────────────────────────────────────────────

export interface ParsedCreditLine {
  id: string;
  lineNumber: number;
  rawText: string;
  serviceDate: string;
  cptCode?: string;
  modifiers: string[];
  description: string;
  /** Signed integer cents; always negative for credits/adjustments. */
  amountCents: number;
}

export interface ParsedUnrecognizedLine {
  id: string;
  lineNumber: number;
  rawText: string;
  serviceDate: string;
  description: string;
  /** Positive integer cents from a line that could not be classified as a charge. */
  amountCents: number;
  reason: string;
}

export interface ParsedBillResult {
  items: BillLineItem[];
  credits: ParsedCreditLine[];
  unrecognizedLines: ParsedUnrecognizedLine[];
}

// ── Shared parsing helpers ───────────────────────────────────────────────

const CREDIT_KEYWORD_PATTERN = /\b(?:credit|refund|adjustment|discount)\b/i;
const CREDIT_INDICATOR_PATTERN =
  /(?:^\s*\(?CR\)?(?=\s|$)|\b\(?CR\)?\s*[.;,]?\s*$)/i;
const SUMMARY_LINE_PATTERN =
  /^(?:grand\s+total|total|subtotal|sub-total|balance(?:\s+due)?|amount\s+due|statement\s+total|invoice\s+total)\b/i;

/**
 * Convert a currency-ish string to signed integer cents.
 * Strips "$", commas, and whitespace, then rounds Number(value) * 100.
 * Parentheses and leading minus signs produce negative values.
 */
function hasCreditIndicator(text: string): boolean {
  return (
    CREDIT_KEYWORD_PATTERN.test(text) || CREDIT_INDICATOR_PATTERN.test(text)
  );
}

function parseCents(raw: string): number | null {
  let cleaned = raw
    .trim()
    .replace(CREDIT_INDICATOR_PATTERN, " ")
    .replace(/\b(?:credit|refund|adjustment|discount)\b/gi, " ")
    .replace(/[$,\s]/g, "")
    .replace(/[−–—]/g, "-");

  if (cleaned.length === 0) {
    return null;
  }

  let negative = false;

  // Support accounting-style negatives such as "($125.00)".
  if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
    negative = true;
    cleaned = cleaned.slice(1, -1);
  }

  // Support leading minus, trailing minus ("200.00-"), or both.
  if (cleaned.startsWith("-")) {
    negative = true;
    cleaned = cleaned.slice(1);
  }
  if (cleaned.endsWith("-")) {
    negative = true;
    cleaned = cleaned.slice(0, -1);
  }

  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    return null;
  }

  const value = Number(cleaned);
  if (!Number.isFinite(value)) {
    return null;
  }

  return Math.round(value * 100) * (negative ? -1 : 1);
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

function uniqueModifiers(modifiers: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of modifiers) {
    const modifier = raw
      .trim()
      .replace(/^[-–—]+/, "")
      .toUpperCase();
    if (modifier.length > 0 && !seen.has(modifier)) {
      seen.add(modifier);
      result.push(modifier);
    }
  }
  return result;
}

/**
 * Parse a CPT/HCPCS code plus any attached hyphenated modifiers, e.g.
 * "84484-91" -> { cptCode: "84484", inlineModifiers: ["91"] }.
 */
function parseCodeAndModifiers(
  raw: string,
): { cptCode: string; inlineModifiers: string[] } | null {
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  if (trimmed.length === 0) {
    return null;
  }

  // Never treat currency or decimal money strings as CPT/HCPCS codes.
  if (/[$−–—]/.test(trimmed) || /\d[\d,]*\.\d{2}/.test(trimmed)) {
    return null;
  }

  const match =
    /(?<![\w,.])(\d{5}|[A-Z]\d{4})((?:-[A-Z0-9]{1,4})+)?(?![\w,.])/i.exec(
      trimmed,
    );
  if (!match?.[1]) {
    return null;
  }

  const cptCode = match[1].toUpperCase();
  const inlineModifiers = uniqueModifiers(
    (match[2] ?? "").split("-").filter(Boolean),
  );
  return { cptCode, inlineModifiers };
}

function parseModifiers(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === "-" || trimmed === "—") {
    return [];
  }

  return uniqueModifiers(trimmed.split(/[,\s;/|]+/));
}

function extractQuantityFromText(text: string): number | null {
  const labeled = /\b(?:qty|quantity)\s*[:=]?\s*(\d{1,4})\b/i.exec(text);
  const prefixed = /(?:^|[\s(])[x×]\s*(\d{1,4})\b/i.exec(text);
  const suffixed = /\b(\d{1,4})\s*[x×]\b/i.exec(text);

  for (const match of [labeled, prefixed, suffixed]) {
    if (match?.[1]) {
      const value = Number(match[1]);
      if (Number.isFinite(value) && value > 0) {
        return Math.round(value);
      }
    }
  }
  return null;
}

function stripQuantityTokens(text: string): string {
  return text
    .replace(/\b(?:qty|quantity)\s*[:=]?\s*\d{1,4}\b/gi, " ")
    .replace(/(^|\s)[x×]\s*\d{1,4}\b/gi, " ")
    .replace(/\b\d{1,4}\s*[x×]\b/gi, " ");
}

function parseQuantity(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return 1;
  }

  const value = Number(trimmed.replace(/[,\s]/g, ""));
  if (Number.isFinite(value) && value > 0) {
    return Math.max(1, Math.round(value));
  }

  return extractQuantityFromText(trimmed) ?? 1;
}

function isSummaryOrHeaderLine(line: string): boolean {
  return SUMMARY_LINE_PATTERN.test(line.trim());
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

function findColumn(
  normalizedHeaders: readonly string[],
  key: ColumnKey,
): number {
  const aliases = HEADER_ALIASES[key];

  for (let index = 0; index < normalizedHeaders.length; index += 1) {
    const header = normalizedHeaders[index] ?? "";
    if (aliases.includes(header)) {
      return index;
    }
  }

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
  const firstLine =
    text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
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
 * Recognized positive service charges become `items`, negative/credit rows
 * become `credits`, and dollar-bearing rows without a valid CPT/HCPCS code
 * become `unrecognizedLines` instead of being silently dropped.
 */
export function parseCsvBill(csvText: string): ParsedBillResult {
  const empty: ParsedBillResult = {
    items: [],
    credits: [],
    unrecognizedLines: [],
  };

  const text = csvText.replace(/^\uFEFF/, "");
  if (text.trim().length === 0) {
    return empty;
  }

  const preferredDelimiter = detectDelimiter(text);
  const fallbackDelimiter: "," | "\t" =
    preferredDelimiter === "," ? "\t" : ",";
  const structure =
    locateCsvStructure(text, preferredDelimiter) ??
    locateCsvStructure(text, fallbackDelimiter);

  if (!structure) {
    return empty;
  }

  const { rows, headerRowIndex, headerCount, columns } = structure;

  const cellAt = (row: readonly string[], columnIndex: number): string => {
    if (columnIndex < 0 || columnIndex >= row.length) {
      return "";
    }
    return row[columnIndex] ?? "";
  };

  const items: BillLineItem[] = [];
  const credits: ParsedCreditLine[] = [];
  const unrecognizedLines: ParsedUnrecognizedLine[] = [];

  for (
    let rowIndex = headerRowIndex + 1;
    rowIndex < rows.length;
    rowIndex += 1
  ) {
    const rawRow = rows[rowIndex];
    if (!rawRow) {
      continue;
    }

    const row = fitRowToHeaders(rawRow, headerCount, columns.billed);
    const rawText = rawRow.join(" | ").trim();
    const lineNumber = rowIndex + 1;
    const codeCell = cellAt(row, columns.cptCode).trim();
    const descriptionCell = cellAt(row, columns.description).trim();
    const rowText = rawRow.join(" ").trim();

    if (isSummaryOrHeaderLine(rowText)) {
      continue;
    }

    const billedCell = cellAt(row, columns.billed);
    const signedCents = parseCents(billedCell);
    if (signedCents === null) {
      const amountTokens = findRawAmounts(billedCell);
      const firstAmount = amountTokens[0];
      if (amountTokens.length > 1 && firstAmount) {
        unrecognizedLines.push({
          id: `csv-unrecognized-${unrecognizedLines.length + 1}`,
          lineNumber,
          rawText,
          serviceDate: normalizeDate(cellAt(row, columns.serviceDate)),
          description:
            descriptionCell || codeCell || "Unrecognized line",
          amountCents: firstAmount.magnitudeCents,
          reason: "Multiple monetary amounts on line — manual review required",
        });
      }
      continue;
    }

    const codeInfo = parseCodeAndModifiers(codeCell);
    const modifiers = uniqueModifiers([
      ...(codeInfo?.inlineModifiers ?? []),
      ...parseModifiers(cellAt(row, columns.modifiers)),
    ]);
    const quantityCell = cellAt(row, columns.quantity).trim();
    const quantity =
      quantityCell.length > 0
        ? parseQuantity(quantityCell)
        : extractQuantityFromText(descriptionCell) ?? 1;
    const serviceDate = normalizeDate(cellAt(row, columns.serviceDate));
    const isCredit =
      signedCents < 0 ||
      hasCreditIndicator(descriptionCell) ||
      hasCreditIndicator(codeCell) ||
      hasCreditIndicator(billedCell);

    if (isCredit) {
      const description =
        descriptionCell ||
        codeCell ||
        "Credit / adjustment";
      const credit: ParsedCreditLine = {
        id: `csv-credit-${credits.length + 1}`,
        lineNumber,
        rawText,
        serviceDate,
        modifiers,
        description,
        amountCents: -Math.abs(signedCents),
      };
      if (codeInfo) {
        credit.cptCode = codeInfo.cptCode;
      }
      credits.push(credit);
      continue;
    }

    if (!codeInfo) {
      unrecognizedLines.push({
        id: `csv-unrecognized-${unrecognizedLines.length + 1}`,
        lineNumber,
        rawText,
        serviceDate,
        description:
          descriptionCell || codeCell || "Unrecognized line",
        amountCents: signedCents,
        reason: "No valid 5-character CPT/HCPCS code found",
      });
      continue;
    }

    items.push({
      id: `csv-${items.length + 1}`,
      serviceDate,
      cptCode: codeInfo.cptCode,
      modifiers,
      description:
        descriptionCell.length > 0 ? descriptionCell : "Itemized charge",
      quantity,
      billedCents: signedCents,
    });
  }

  return { items, credits, unrecognizedLines };
}

// ── Raw itemized-text parser ─────────────────────────────────────────────

const RAW_CODE_PATTERN =
  /(?<![\w,.])([0-9]{5}|[A-Z][0-9]{4})((?:-[A-Z0-9]{1,4})+)?(?![\w,.])/i;
const RAW_DATE_PATTERN =
  /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/;

// Monetary token matcher:
// - parentheses: ($200.00), (200.00), ($55)
// - dollar amounts: $1,650.00, $55, -$200.00, −$200.00, $200.00-, $200.00−
// - non-dollar decimal amounts: 1,650.00, 200.00-, −200.00
// Bare whole numbers (dates, CPT codes, quantities) are never matched as money.
const MINUS_CLASS = "\\-\\u2212\\u2013\\u2014";
const RAW_AMOUNT_GLOBAL_PATTERN = new RegExp(
  `(?<![\\d.,])(?:\\(\\s*[${MINUS_CLASS}]?\\s*\\$?\\s*[${MINUS_CLASS}]?\\s*(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?\\s*[${MINUS_CLASS}]?\\s*\\)|[${MINUS_CLASS}]?\\s*\\$\\s*[${MINUS_CLASS}]?\\s*(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?(?:\\s*[${MINUS_CLASS}])?|[${MINUS_CLASS}]?\\s*(?:\\d{1,3}(?:,\\d{3})+|\\d+)\\.\\d{1,2}(?:\\s*[${MINUS_CLASS}])?)(?![\\d,]|\\.\\d)`,
  "g",
);

interface RawAmountInfo {
  amountText: string;
  magnitudeCents: number;
  isNegative: boolean;
  creditKeyword: boolean;
  index: number;
  length: number;
}

function parseRawAmountToken(
  token: string,
  line: string,
  index: number,
): RawAmountInfo | null {
  const amountText = token.trim();
  if (amountText.length === 0) {
    return null;
  }

  const parenthesized =
    amountText.startsWith("(") && amountText.endsWith(")");
  const inner = parenthesized ? amountText.slice(1, -1) : amountText;
  const hasMinusSign = /[-\u2212\u2013\u2014]/.test(inner);
  const cleaned = inner.replace(/[-\u2212\u2013\u2014$(),\s]/g, "");

  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }

  const numeric = Number(cleaned);
  if (!Number.isFinite(numeric)) {
    return null;
  }

  const magnitudeCents = Math.round(numeric * 100);
  const creditKeyword = hasCreditIndicator(line);
  const isNegative = parenthesized || hasMinusSign || creditKeyword;

  return {
    amountText,
    magnitudeCents,
    isNegative,
    creditKeyword,
    index,
    length: token.length,
  };
}

function findRawAmounts(line: string): RawAmountInfo[] {
  const results: RawAmountInfo[] = [];
  for (const match of line.matchAll(RAW_AMOUNT_GLOBAL_PATTERN)) {
    const index = match.index ?? 0;
    const token = match[0];
    const info = parseRawAmountToken(token, line, index);
    if (info) {
      results.push(info);
    }
  }
  return results;
}

function maskAmountTokens(
  line: string,
  amounts: readonly RawAmountInfo[],
): string {
  let masked = line;
  for (const amount of [...amounts].sort((a, b) => b.index - a.index)) {
    masked =
      masked.slice(0, amount.index) +
      " ".repeat(amount.length) +
      masked.slice(amount.index + amount.length);
  }
  return masked;
}

function stripListPrefix(rawLine: string): string {
  const trimmed = rawLine.trim();
  const bullet = /^([-*•]+|\d+[.)])\s+/.exec(trimmed);
  if (!bullet?.[1]) {
    return trimmed;
  }

  const rest = trimmed.slice(bullet[0].length);
  // Keep a leading minus when it is part of a negative dollar amount.
  if (
    bullet[1] === "-" &&
    /^(?:\$|\d[\d,]*\.\d{2}|\(\s*\$?\s*\d)/.test(rest)
  ) {
    return trimmed;
  }
  return rest.trim();
}

/**
 * Extract line items, credits, and unrecognized dollar-bearing lines from
 * pasted or PDF-extracted itemized bill text.
 *
 * - Hyphenated codes like `84484-91` become cptCode 84484 + modifier 91.
 * - Explicit quantities (`qty 3`, `x3`, `Qty: 3`) are honored.
 * - Negative amounts and credit/adjustment rows are kept as credits, never
 *   flipped into positive charges.
 * - Dollar-bearing lines with no CPT/HCPCS code are returned in
 *   `unrecognizedLines` for Import Review instead of being dropped.
 */
export function parseRawBillText(rawText: string): ParsedBillResult {
  const items: BillLineItem[] = [];
  const credits: ParsedCreditLine[] = [];
  const unrecognizedLines: ParsedUnrecognizedLine[] = [];
  const lines = rawText.split(/\r?\n/);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const rawLine = lines[lineIndex] ?? "";
    const lineNumber = lineIndex + 1;
    const line = stripListPrefix(rawLine);

    if (line.length === 0) {
      continue;
    }

    if (isSummaryOrHeaderLine(line)) {
      continue;
    }

    const amountInfos = findRawAmounts(line);
    if (amountInfos.length === 0) {
      continue;
    }

    const dateMatch = RAW_DATE_PATTERN.exec(line);
    const serviceDate = dateMatch?.[1] ? normalizeDate(dateMatch[1]) : "";
    // Mask monetary tokens before looking for a CPT/HCPCS code so values like
    // "$12345.00" can never be misread as code 12345.
    const lineWithoutAmounts = maskAmountTokens(line, amountInfos);
    const codeMatch = RAW_CODE_PATTERN.exec(lineWithoutAmounts);
    const codeInfo = codeMatch?.[1]
      ? {
          cptCode: codeMatch[1].toUpperCase(),
          inlineModifiers: uniqueModifiers(
            (codeMatch[2] ?? "").split("-").filter(Boolean),
          ),
        }
      : null;
    const quantity = extractQuantityFromText(line) ?? 1;

    let description = lineWithoutAmounts;
    if (dateMatch?.[0]) {
      description = description.replace(dateMatch[0], " ");
    }
    if (codeMatch?.[0]) {
      description = description.replace(codeMatch[0], " ");
    }
    description = stripQuantityTokens(description)
      .replace(/\s+/g, " ")
      .replace(/^[\s\-−–—|:;,]+|[\s\-−–—|:;,]+$/g, "")
      .trim();

    const rawTextLine = rawLine.trim();

    // Multiple monetary amounts on one line are ambiguous — never guess.
    if (amountInfos.length > 1) {
      const firstAmount = amountInfos[0];
      if (!firstAmount) {
        continue;
      }
      unrecognizedLines.push({
        id: `raw-unrecognized-${unrecognizedLines.length + 1}`,
        lineNumber,
        rawText: rawTextLine,
        serviceDate,
        description: description || "Unrecognized line",
        amountCents: firstAmount.magnitudeCents,
        reason: "Multiple monetary amounts on line — manual review required",
      });
      continue;
    }

    const amountInfo = amountInfos[0];
    if (!amountInfo) {
      continue;
    }

    if (amountInfo.isNegative) {
      const credit: ParsedCreditLine = {
        id: `raw-credit-${credits.length + 1}`,
        lineNumber,
        rawText: rawTextLine,
        serviceDate,
        modifiers: codeInfo?.inlineModifiers ?? [],
        description: description || "Credit / adjustment",
        amountCents: -amountInfo.magnitudeCents,
      };
      if (codeInfo) {
        credit.cptCode = codeInfo.cptCode;
      }
      credits.push(credit);
      continue;
    }

    if (!codeInfo) {
      unrecognizedLines.push({
        id: `raw-unrecognized-${unrecognizedLines.length + 1}`,
        lineNumber,
        rawText: rawTextLine,
        serviceDate,
        description: description || "Unrecognized line",
        amountCents: amountInfo.magnitudeCents,
        reason: "No 5-character CPT/HCPCS code found",
      });
      continue;
    }

    items.push({
      id: `raw-${items.length + 1}`,
      serviceDate,
      cptCode: codeInfo.cptCode,
      modifiers: codeInfo.inlineModifiers,
      description: description || `CPT ${codeInfo.cptCode}`,
      quantity,
      billedCents: amountInfo.magnitudeCents,
    });
  }

  return { items, credits, unrecognizedLines };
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
