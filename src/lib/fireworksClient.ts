import type {
  AuditFinding,
  BillAuditReport,
  BillLineItem,
} from "../types/bill";
import { computeSelectedTotals, formatCents } from "./auditEngine";

/**
 * Direct browser client for Fireworks AI's OpenAI-compatible chat endpoint.
 *
 * Security: the API key is supplied by the caller from React state /
 * sessionStorage and is only ever sent in the Authorization header to
 * https://api.fireworks.ai. It is never logged, persisted here, or sent to any
 * other origin.
 */

export const FIREWORKS_API_URL =
  "https://api.fireworks.ai/inference/v1/chat/completions";

export const FIREWORKS_DEFAULT_MODEL =
  "accounts/fireworks/models/llama-v3p3-70b-instruct";

export const FIREWORKS_DEEPSEEK_MODEL =
  "accounts/fireworks/models/deepseek-v3p1";

export const FIREWORKS_MODEL_OPTIONS = [
  {
    id: FIREWORKS_DEFAULT_MODEL,
    label: "Llama 3.3 70B Instruct",
    shortLabel: "llama-v3p3-70b-instruct",
  },
  {
    id: FIREWORKS_DEEPSEEK_MODEL,
    label: "DeepSeek V3.1",
    shortLabel: "deepseek-v3p1",
  },
] as const;

export const FIREWORKS_CUSTOM_MODEL_VALUE = "custom";

export interface FireworksChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface FireworksExtractionResult {
  items: BillLineItem[];
  latencyMs: number;
  tokensPerSec: number;
  model: string;
  completionTokens: number;
  promptTokens: number;
  totalTokens: number;
}

export interface BillingDeskTurnResult {
  reply: string;
  latencyMs: number;
  tokensPerSec: number;
  model: string;
}

/** Telemetry passed to the audited ledger after AI or local extraction. */
export interface ScanTelemetry {
  mode: "fireworks" | "local";
  lineCount: number;
  latencyMs: number;
  tokensPerSec: number | null;
  model: string;
  sourceLabel: string;
}

export type FireworksErrorCode =
  | "config"
  | "auth"
  | "network"
  | "rate_limit"
  | "response"
  | "json";

export class FireworksClientError extends Error {
  readonly code: FireworksErrorCode;

  constructor(message: string, code: FireworksErrorCode) {
    super(message);
    this.name = "FireworksClientError";
    this.code = code;
  }
}

interface FireworksApiPayload {
  model?: unknown;
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    total_tokens?: unknown;
  };
}

interface FireworksCompletion {
  content: string;
  model: string;
  latencyMs: number;
  tokensPerSec: number;
  completionTokens: number;
  promptTokens: number;
  totalTokens: number;
}

interface FireworksChatRequest {
  apiKey: string;
  model?: string;
  messages: FireworksChatMessage[];
  temperature: number;
  maxTokens: number;
}

const REQUEST_TIMEOUT_MS = 60_000;

const EXTRACTION_SYSTEM_PROMPT = `You are a medical bill line-item extraction engine. Read messy PDF/OCR or pasted hospital bill text and extract ONLY the itemized service lines that actually appear in the text.

Return STRICT JSON only: a JSON array with no markdown fences, no commentary, and no wrapper object. Each array element must be an object with exactly these keys:
{
  "serviceDate": "YYYY-MM-DD" or "",
  "cptCode": "5-character CPT or HCPCS code",
  "modifiers": ["array", "of", "modifier", "strings"],
  "description": "service description as shown",
  "quantity": 1,
  "billedDollars": 1650.00,
  "providerType": "facility" | "physician" | "ancillary" | null,
  "inNetwork": true | false | null,
  "isEmergency": true | false | null
}

Rules:
- Never invent CPT/HCPCS codes, charges, dates, providers, or quantities that are not supported by the text.
- Do not include headers, totals, subtotals, balances, disclaimers, or non-service lines.
- If a service line has no valid 5-character CPT/HCPCS code or no billed charge, omit it.
- Convert MM/DD/YYYY or YYYY-MM-DD dates to YYYY-MM-DD; use "" when no date is stated.
- billedDollars is the line's billed charge in dollars (not cents), with two decimal places.
- quantity defaults to 1. modifiers defaults to [].
- providerType, inNetwork, and isEmergency are null when the text does not state them.
- Return [] if there are no billable service lines.`;

function nowMs(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

/** Short display name for telemetry badges, e.g. llama-v3p3-70b-instruct. */
export function shortModelName(model: string): string {
  const trimmed = model.trim();
  const parts = trimmed.split("/");
  return parts[parts.length - 1] || trimmed || "fireworks-model";
}

function finiteNonNegativeInteger(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return 0;
  }
  return Math.round(numeric);
}

function errorDetailFromBody(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return "";
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    const message =
      typeof parsed.error === "string"
        ? parsed.error
        : parsed.error?.message ?? parsed.message;
    if (typeof message === "string" && message.trim()) {
      return message.trim().slice(0, 180);
    }
  } catch {
    // Fall back to the raw body excerpt.
  }

  return trimmed.replace(/\s+/g, " ").slice(0, 180);
}

function httpError(status: number, detail: string): FireworksClientError {
  if (status === 401 || status === 403) {
    return new FireworksClientError(
      `Fireworks rejected the API key (HTTP ${status}). Check that the key is active and starts with fw_ in the AI Boost bar.`,
      "auth",
    );
  }
  if (status === 429) {
    return new FireworksClientError(
      "Fireworks rate limit reached (HTTP 429). Wait a moment and try again.",
      "rate_limit",
    );
  }
  if (status === 404) {
    return new FireworksClientError(
      `Fireworks could not find that model (HTTP 404)${detail ? `: ${detail}` : "."} Check the model ID in the AI Boost bar.`,
      "config",
    );
  }
  if (status >= 500) {
    return new FireworksClientError(
      `Fireworks AI is temporarily unavailable (HTTP ${status}). Try again shortly or switch to Local Deterministic Mode.`,
      "response",
    );
  }
  return new FireworksClientError(
    `Fireworks rejected the request (HTTP ${status})${detail ? `: ${detail}` : "."}`,
    "response",
  );
}

async function callFireworksChat(
  request: FireworksChatRequest,
): Promise<FireworksCompletion> {
  const apiKey = request.apiKey.trim();
  if (!apiKey) {
    throw new FireworksClientError(
      "Add your Fireworks API key in the Fireworks AI Boost bar to use open-weight inference.",
      "config",
    );
  }

  const model = request.model?.trim() || FIREWORKS_DEFAULT_MODEL;
  const startedAt = nowMs();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(FIREWORKS_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: request.messages,
          temperature: request.temperature,
          max_tokens: request.maxTokens,
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === "AbortError" || controller.signal.aborted)
      ) {
        throw new FireworksClientError(
          "Fireworks took too long to respond. Try again or switch to Local Deterministic Mode.",
          "network",
        );
      }
      throw new FireworksClientError(
        "Could not reach Fireworks AI. Check your internet connection and try again, or switch to Local Deterministic Mode.",
        "network",
      );
    }

    if (!response.ok) {
      let detail = "";
      try {
        detail = errorDetailFromBody(await response.text());
      } catch {
        detail = "";
      }
      throw httpError(response.status, detail);
    }

    let payload: FireworksApiPayload;
    try {
      payload = (await response.json()) as FireworksApiPayload;
    } catch {
      throw new FireworksClientError(
        "Fireworks returned a malformed response that was not valid JSON. Try again or use the local parser.",
        "response",
      );
    }

    const latencyMs = Math.max(1, Math.round(nowMs() - startedAt));
    const rawContent = payload.choices?.[0]?.message?.content;
    if (typeof rawContent !== "string" || rawContent.trim().length === 0) {
      throw new FireworksClientError(
        "Fireworks returned an empty reply. Try again or switch to Local Deterministic Mode.",
        "response",
      );
    }

    const completionTokens = finiteNonNegativeInteger(
      payload.usage?.completion_tokens,
    );
    const promptTokens = finiteNonNegativeInteger(payload.usage?.prompt_tokens);
    const totalTokens =
      finiteNonNegativeInteger(payload.usage?.total_tokens) ||
      completionTokens + promptTokens;
    const tokensPerSec =
      completionTokens > 0 ? completionTokens / (latencyMs / 1000) : 0;

    return {
      content: rawContent.trim(),
      model:
        typeof payload.model === "string" && payload.model.trim()
          ? payload.model.trim()
          : model,
      latencyMs,
      tokensPerSec,
      completionTokens,
      promptTokens,
      totalTokens,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

function extractJsonValue(content: string): unknown {
  const trimmed = content.trim();
  const candidates: string[] = [trimmed];

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }

  const firstBracket = trimmed.indexOf("[");
  const lastBracket = trimmed.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    candidates.push(trimmed.slice(firstBracket, lastBracket + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown;
    } catch {
      // Try the next candidate shape.
    }
  }

  throw new FireworksClientError(
    "Fireworks returned a response that was not valid JSON. Try again or use the local parser.",
    "json",
  );
}

function normalizeDateValue(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return "";
  }

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
  if (iso) {
    return `${iso[1]}-${(iso[2] ?? "").padStart(2, "0")}-${(iso[3] ?? "").padStart(2, "0")}`;
  }

  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (slash) {
    return `${slash[3]}-${(slash[1] ?? "").padStart(2, "0")}-${(slash[2] ?? "").padStart(2, "0")}`;
  }

  return "";
}

function sanitizeCptCode(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }
  const raw = String(value).trim().toUpperCase();
  if (/^(?:\d{5}|[A-Z]\d{4})$/.test(raw)) {
    return raw;
  }
  const match = /\b(\d{5}|[A-Z]\d{4})\b/.exec(raw);
  return match?.[1] ?? null;
}

function sanitizeModifiers(value: unknown): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,\s;/|]+/)
      : [];

  const modifiers: string[] = [];
  for (const raw of rawList) {
    if (typeof raw !== "string" && typeof raw !== "number") {
      continue;
    }
    const modifier = String(raw)
      .trim()
      .replace(/^[-–—]+/, "")
      .toUpperCase();
    if (/^[A-Z0-9]{1,4}$/.test(modifier) && !modifiers.includes(modifier)) {
      modifiers.push(modifier);
    }
  }
  return modifiers;
}

function sanitizeQuantity(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(1, Math.round(value));
  }
  if (typeof value === "string") {
    const match = /-?\d+(?:\.\d+)?/.exec(value.replace(/,/g, ""));
    if (match) {
      const numeric = Number(match[0]);
      if (Number.isFinite(numeric) && numeric > 0) {
        return Math.max(1, Math.round(numeric));
      }
    }
  }
  return 1;
}

function sanitizeBilledCents(value: unknown): number | null {
  let numeric: number;
  if (typeof value === "number") {
    numeric = value;
  } else if (typeof value === "string") {
    let cleaned = value.trim().replace(/[$,\s]/g, "");
    if (cleaned.startsWith("(") && cleaned.endsWith(")")) {
      cleaned = `-${cleaned.slice(1, -1)}`;
    }
    if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) {
      return null;
    }
    numeric = Number(cleaned);
  } else {
    return null;
  }

  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return Math.round(numeric * 100);
}

function sanitizeProviderType(value: unknown): BillLineItem["providerType"] {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "facility" ||
    normalized === "physician" ||
    normalized === "ancillary"
  ) {
    return normalized;
  }
  return undefined;
}

function sanitizeBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "yes", "1"].includes(normalized)) {
      return true;
    }
    if (["false", "no", "0"].includes(normalized)) {
      return false;
    }
  }
  return undefined;
}

function sanitizeExtractedItems(raw: unknown): BillLineItem[] {
  if (!Array.isArray(raw)) {
    throw new FireworksClientError(
      "Fireworks returned JSON, but not an array of line items. Try again or use the local parser.",
      "json",
    );
  }

  const items: BillLineItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      continue;
    }

    const record = entry as Record<string, unknown>;
    const cptCode = sanitizeCptCode(
      record.cptCode ?? record.code ?? record.cpt ?? record.hcpcs,
    );
    if (!cptCode) {
      continue;
    }

    const billedCents = sanitizeBilledCents(
      record.billedDollars ??
        record.billedAmount ??
        record.amount ??
        record.charge ??
        record.billed,
    );
    if (billedCents === null) {
      continue;
    }

    const descriptionRaw =
      typeof record.description === "string" ? record.description.trim() : "";
    const description = descriptionRaw
      ? descriptionRaw.slice(0, 300)
      : `CPT ${cptCode}`;

    const item: BillLineItem = {
      id: `fw-${items.length + 1}`,
      serviceDate: normalizeDateValue(record.serviceDate ?? record.date),
      cptCode,
      modifiers: sanitizeModifiers(record.modifiers ?? record.modifier),
      description,
      quantity: sanitizeQuantity(record.quantity ?? record.qty),
      billedCents,
    };

    const providerType = sanitizeProviderType(record.providerType);
    if (providerType) {
      item.providerType = providerType;
    }

    const inNetwork = sanitizeBoolean(record.inNetwork);
    if (inNetwork !== undefined) {
      item.inNetwork = inNetwork;
    }

    const isEmergency = sanitizeBoolean(record.isEmergency);
    if (isEmergency !== undefined) {
      item.isEmergency = isEmergency;
    }

    items.push(item);
  }

  if (raw.length > 0 && items.length === 0) {
    throw new FireworksClientError(
      "Fireworks returned line items, but none had a valid CPT/HCPCS code and billed charge. Try again or use the local parser.",
      "json",
    );
  }

  return items;
}

/**
 * Use a Fireworks open-weight chat model to extract itemized service lines from
 * messy PDF/OCR or pasted bill text. Returns sanitized integer-cent line items
 * plus real wall-clock latency and completion-token throughput.
 */
export async function extractBillWithFireworks(
  rawText: string,
  apiKey: string,
  model: string = FIREWORKS_DEFAULT_MODEL,
): Promise<FireworksExtractionResult> {
  const text = rawText.trim();
  if (!text) {
    throw new FireworksClientError(
      "No bill text to scan. Upload a PDF with selectable text or paste itemized lines first.",
      "config",
    );
  }

  const completion = await callFireworksChat({
    apiKey,
    model,
    messages: [
      { role: "system", content: EXTRACTION_SYSTEM_PROMPT },
      {
        role: "user",
        content: `Extract every itemized service line from this messy bill text. Return strict JSON array only; never invent charges.\n\n---BEGIN BILL TEXT---\n${text}\n---END BILL TEXT---`,
      },
    ],
    temperature: 0,
    maxTokens: 4096,
  });

  const parsed = extractJsonValue(completion.content);
  const items = sanitizeExtractedItems(parsed);

  return {
    items,
    latencyMs: completion.latencyMs,
    tokensPerSec: completion.tokensPerSec,
    model: completion.model,
    completionTokens: completion.completionTokens,
    promptTokens: completion.promptTokens,
    totalTokens: completion.totalTokens,
  };
}

function buildRehearsalSystemPrompt(
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
): string {
  const totals = computeSelectedTotals(report, selectedFindingIds);
  const itemById = new Map(report.items.map((item) => [item.id, item]));
  const selectedFindings: AuditFinding[] = report.findings.filter((finding) =>
    selectedFindingIds.has(finding.id),
  );

  const typeLabels: Record<AuditFinding["type"], string> = {
    duplicate: "Duplicate charge",
    unbundling: "NCCI unbundling",
    nsa: "Potential billing protection",
    markup: "Chargemaster markup",
    upcoding: "Level 5 ER upcoding review",
  };

  const findingLines = selectedFindings.map((finding) => {
    const item = itemById.get(finding.lineItemId);
    const code = item?.cptCode ?? "unknown";
    const billed = formatCents(item?.billedCents ?? 0);
    return `- [${finding.type}, ${finding.severity}] CPT ${code} | billed ${billed} | finding target ${formatCents(finding.fairTargetCents)} | standalone reduction ${formatCents(finding.estimatedOverchargeCents)} | ${typeLabels[finding.type]} | Citation: ${finding.citation}`;
  });

  return `You are role-playing a hospital billing department representative during a live phone-call rehearsal. The caller is a patient practicing how to dispute selected charges on a hospital bill.

Stay in character as a realistic, polite, sometimes skeptical billing representative. Do not give legal advice. Use ONLY the bill facts and selected findings below; never invent charges, CPT codes, discounts, policies, or promises. Keep replies concise and phone-appropriate (2-4 sentences). Push back realistically on early turns, ask for specifics, and engage with the caller's citations. If the caller asks for a supervisor, a 30-day billing hold, an itemized UB-04, or written confirmation, respond realistically without immediately conceding every point.

PRIVACY-MINIMIZED BILL CONTEXT
Total billed: ${formatCents(totals.totalBilledCents)}
Caller's selected amount to question: ${formatCents(totals.totalFlaggedOverchargeCents)}
Caller's illustrative negotiation target: ${formatCents(totals.totalFairTargetCents)}
Selected findings (${selectedFindings.length}):
${findingLines.length > 0 ? findingLines.join("\n") : "- No findings selected; the caller may ask general billing questions."}

Privacy rules: do not ask for or repeat filenames, facility names, service dates, or service descriptions. Refer to charges only by CPT code and dollar amounts.

Note: selected findings can overlap on the same line; the amount to question above already applies only the single highest reduction per line. Do not add overlapping reductions together.`;
}

/**
 * Run one live billing-desk rehearsal turn against a Fireworks open-weight
 * model, grounded in the current report and selected findings.
 */
export async function runBillingDeskTurn(
  messages: FireworksChatMessage[],
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
  apiKey: string,
  model: string = FIREWORKS_DEFAULT_MODEL,
): Promise<BillingDeskTurnResult> {
  const conversation = messages
    .filter(
      (message) =>
        (message.role === "user" || message.role === "assistant") &&
        message.content.trim().length > 0,
    )
    .map((message) => ({
      role: message.role,
      content: message.content.trim(),
    }));

  if (conversation.length === 0) {
    throw new FireworksClientError(
      "Start the rehearsal by saying something to the billing desk.",
      "config",
    );
  }

  const completion = await callFireworksChat({
    apiKey,
    model,
    messages: [
      {
        role: "system",
        content: buildRehearsalSystemPrompt(report, selectedFindingIds),
      },
      ...conversation,
    ],
    temperature: 0.6,
    maxTokens: 260,
  });

  const reply = completion.content
    .replace(/^(?:billing(?:\s+desk)?|rep(?:resentative)?)\s*:\s*/i, "")
    .trim();

  return {
    reply: reply || completion.content,
    latencyMs: completion.latencyMs,
    tokensPerSec: completion.tokensPerSec,
    model: completion.model,
  };
}
