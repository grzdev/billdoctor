import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSampleBillById } from "../data/sampleBills";
import type { BillAuditReport } from "../types/bill";
import { auditBill, computeSelectedTotals, formatCents } from "./auditEngine";
import {
  FIREWORKS_API_URL,
  FIREWORKS_DEEPSEEK_MODEL,
  FIREWORKS_DEFAULT_MODEL,
  FireworksClientError,
  extractBillWithFireworks,
  runBillingDeskTurn,
} from "./fireworksClient";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function chatPayload(
  content: string,
  completionTokens = 160,
  model: string = FIREWORKS_DEFAULT_MODEL,
) {
  return {
    model,
    choices: [{ message: { role: "assistant", content } }],
    usage: {
      prompt_tokens: 100,
      completion_tokens: completionTokens,
      total_tokens: 100 + completionTokens,
    },
  };
}

function buildErReport(): BillAuditReport {
  const bill = getSampleBillById("er-chest-pain");
  if (!bill) {
    throw new Error("Missing ER sample bill");
  }
  return auditBill({
    billTitle: bill.title,
    facilityName: bill.facilityName,
    isEmergency: bill.isEmergency,
    facilityInNetwork: bill.facilityInNetwork,
    items: bill.items,
  });
}

describe("extractBillWithFireworks", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("parses strict JSON into sanitized integer-cent items with real latency and tok/s telemetry", async () => {
    const nowSpy = vi
      .spyOn(performance, "now")
      .mockReturnValueOnce(1000)
      .mockReturnValueOnce(1800);

    const modelContent = `\`\`\`json
${JSON.stringify([
  {
    serviceDate: "03/14/2025",
    cptCode: "70450",
    modifiers: "",
    description: "CT head without contrast",
    quantity: "1",
    billedDollars: "$1,650.00",
    providerType: "ancillary",
    inNetwork: true,
    isEmergency: true,
  },
  {
    serviceDate: "2025-03-14",
    cptCode: "g0463",
    modifiers: ["-59", "xe"],
    description: "Clinic facility fee",
    quantity: 2,
    billedDollars: 520.5,
    providerType: "facility",
    inNetwork: "false",
    isEmergency: "false",
  },
  {
    serviceDate: "2025-03-14",
    cptCode: "BAD",
    description: "Invalid code row",
    quantity: 1,
    billedDollars: 10,
  },
  {
    serviceDate: "2025-03-14",
    cptCode: "99285",
    description: "Missing charge row",
    quantity: 1,
    billedDollars: null,
  },
])}
\`\`\``;

    fetchMock.mockResolvedValueOnce(jsonResponse(chatPayload(modelContent, 160)));

    const result = await extractBillWithFireworks(
      "messy bill text with OCR noise",
      "fw_test_key_123",
    );

    expect(result.items).toEqual([
      {
        id: "fw-1",
        serviceDate: "2025-03-14",
        cptCode: "70450",
        modifiers: [],
        description: "CT head without contrast",
        quantity: 1,
        billedCents: 165000,
        providerType: "ancillary",
        inNetwork: true,
        isEmergency: true,
      },
      {
        id: "fw-2",
        serviceDate: "2025-03-14",
        cptCode: "G0463",
        modifiers: ["59", "XE"],
        description: "Clinic facility fee",
        quantity: 2,
        billedCents: 52050,
        providerType: "facility",
        inNetwork: false,
        isEmergency: false,
      },
    ]);
    expect(result.items.every((item) => Number.isInteger(item.billedCents))).toBe(
      true,
    );
    expect(result.latencyMs).toBe(800);
    expect(result.tokensPerSec).toBe(200);
    expect(result.model).toBe(FIREWORKS_DEFAULT_MODEL);
    expect(result.completionTokens).toBe(160);
    expect(result.promptTokens).toBe(100);
    expect(result.totalTokens).toBe(260);
    expect(nowSpy).toHaveBeenCalledTimes(2);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(FIREWORKS_API_URL);
    expect(init.method).toBe("POST");

    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer fw_test_key_123");
    expect(headers["Content-Type"]).toBe("application/json");

    const body = JSON.parse(String(init.body)) as {
      model: string;
      temperature: number;
      max_tokens: number;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe(FIREWORKS_DEFAULT_MODEL);
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(4096);
    expect(body.messages[0]?.content).toContain("STRICT JSON");
    expect(body.messages[0]?.content).toContain("Never invent");
    expect(body.messages[1]?.content).toContain("messy bill text with OCR noise");
  });

  it("supports DeepSeek/custom models and returns zero tok/s when usage is missing", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        model: "accounts/fireworks/models/my-custom-billing-model",
        choices: [{ message: { content: "[]" } }],
      }),
    );

    const result = await extractBillWithFireworks(
      "no billable lines here",
      "fw_key",
      "accounts/fireworks/models/my-custom-billing-model",
    );

    expect(result.items).toEqual([]);
    expect(result.tokensPerSec).toBe(0);
    expect(result.completionTokens).toBe(0);
    expect(result.model).toBe("accounts/fireworks/models/my-custom-billing-model");

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { model: string };
    expect(body.model).toBe("accounts/fireworks/models/my-custom-billing-model");
  });

  it("rejects with a clear JSON error when the model returns prose instead of JSON", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(chatPayload("Sorry, I cannot extract that bill.", 20)),
    );

    let caught: unknown;
    try {
      await extractBillWithFireworks("bill text", "fw_key");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(FireworksClientError);
    expect((caught as FireworksClientError).code).toBe("json");
    expect((caught as Error).message).toMatch(/not valid JSON/i);
  });

  it("rejects when the model returns JSON that is not an array", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(chatPayload(JSON.stringify({ items: [] }), 20)),
    );

    await expect(
      extractBillWithFireworks("bill text", "fw_key"),
    ).rejects.toThrow(/not an array of line items/i);
  });

  it("rejects when every returned row fails CPT/charge validation", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        chatPayload(
          JSON.stringify([
            { cptCode: "NOPE", billedDollars: 100 },
            { cptCode: "70450", billedDollars: 0 },
          ]),
          30,
        ),
      ),
    );

    await expect(
      extractBillWithFireworks("bill text", "fw_key"),
    ).rejects.toThrow(/none had a valid CPT\/HCPCS code and billed charge/i);
  });

  it("maps HTTP 401 to a friendly API-key error", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: "Invalid API key" } }, 401),
    );

    let caught: unknown;
    try {
      await extractBillWithFireworks("bill text", "fw_bad_key");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(FireworksClientError);
    expect((caught as FireworksClientError).code).toBe("auth");
    expect((caught as Error).message).toMatch(/rejected the API key/i);
    expect((caught as Error).message).not.toContain("fw_bad_key");
  });

  it("maps network failures to a friendly connectivity error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    let caught: unknown;
    try {
      await extractBillWithFireworks("bill text", "fw_key");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(FireworksClientError);
    expect((caught as FireworksClientError).code).toBe("network");
    expect((caught as Error).message).toMatch(/Could not reach Fireworks AI/i);
  });

  it("rejects an empty API key before making a network request", async () => {
    await expect(
      extractBillWithFireworks("bill text", "   "),
    ).rejects.toThrow(/Add your Fireworks API key/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("runBillingDeskTurn", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("grounds the system prompt in selected findings and returns reply telemetry", async () => {
    const report = buildErReport();
    const selectedIds = new Set(report.findings.map((finding) => finding.id));
    const totals = computeSelectedTotals(report, selectedIds);

    vi.spyOn(performance, "now")
      .mockReturnValueOnce(5000)
      .mockReturnValueOnce(5600);

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        chatPayload(
          "Billing: I see two 70450 charges on March 14. Which one are you disputing?",
          90,
          FIREWORKS_DEEPSEEK_MODEL,
        ),
      ),
    );

    const result = await runBillingDeskTurn(
      [
        {
          role: "user",
          content: "I'm calling about the duplicate 70450 CT charges on my bill.",
        },
      ],
      report,
      selectedIds,
      "fw_live_key",
      FIREWORKS_DEEPSEEK_MODEL,
    );

    expect(result).toEqual({
      reply: "I see two 70450 charges on March 14. Which one are you disputing?",
      latencyMs: 600,
      tokensPerSec: 150,
      model: FIREWORKS_DEEPSEEK_MODEL,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(FIREWORKS_API_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer fw_live_key",
    );

    const body = JSON.parse(String(init.body)) as {
      model: string;
      temperature: number;
      max_tokens: number;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe(FIREWORKS_DEEPSEEK_MODEL);
    expect(body.temperature).toBe(0.6);
    expect(body.max_tokens).toBe(260);

    const systemPrompt = body.messages[0]?.content ?? "";
    expect(body.messages[0]?.role).toBe("system");
    expect(systemPrompt).toContain("billing department representative");
    // Privacy-minimized rehearsal context: no facility, bill title, dates, or descriptions.
    expect(systemPrompt).not.toContain(report.billTitle);
    expect(systemPrompt).not.toContain(report.facilityName);
    expect(systemPrompt).not.toContain("2025-03-14");
    expect(systemPrompt).not.toContain("CT head without contrast");
    expect(systemPrompt).not.toContain("Emergency department visit");
    expect(systemPrompt).toContain("70450");
    expect(systemPrompt).toContain("99285");
    expect(systemPrompt).toContain(formatCents(totals.totalFlaggedOverchargeCents));
    expect(systemPrompt).toContain(formatCents(totals.totalFairTargetCents));
    expect(systemPrompt).toContain("Do not add overlapping reductions together");

    expect(body.messages[1]).toEqual({
      role: "user",
      content: "I'm calling about the duplicate 70450 CT charges on my bill.",
    });
  });

  it("rejects an empty conversation before calling Fireworks", async () => {
    const report = buildErReport();
    await expect(
      runBillingDeskTurn([], report, new Set(), "fw_key"),
    ).rejects.toThrow(/Start the rehearsal/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
