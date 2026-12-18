import { describe, expect, it } from "vitest";
import { SAMPLE_BILLS, getSampleBillById } from "../data/sampleBills";
import type {
  AuditFinding,
  AuditFlagType,
  BillAuditReport,
  BillLineItem,
} from "../types/bill";
import {
  auditBill,
  computeSelectedTotals,
  formatCents,
  type AuditBillInput,
} from "./auditEngine";
import {
  generateDisputeLetter,
  generatePhoneScript,
  buildAuditReceiptJson,
} from "./letterGenerator";
import { parseCsvBill, parseRawBillText } from "./parsers";

// ── Test helpers ─────────────────────────────────────────────────────────

function requireSampleBill(id: string) {
  const bill = getSampleBillById(id);
  if (!bill) {
    throw new Error(`Missing sample bill: ${id}`);
  }
  return bill;
}

function auditSample(id: string): BillAuditReport {
  const bill = requireSampleBill(id);
  return auditBill({
    billTitle: bill.title,
    facilityName: bill.facilityName,
    isEmergency: bill.isEmergency,
    facilityInNetwork: bill.facilityInNetwork,
    items: bill.items,
  });
}

function allFindingIds(report: BillAuditReport): Set<string> {
  return new Set(report.findings.map((finding) => finding.id));
}

function findingsForLine(
  report: BillAuditReport,
  lineItemId: string,
  type?: AuditFlagType,
): AuditFinding[] {
  return report.findings.filter(
    (finding) =>
      finding.lineItemId === lineItemId &&
      (type === undefined || finding.type === type),
  );
}

function findingsOfType(
  report: BillAuditReport,
  type: AuditFlagType,
): AuditFinding[] {
  return report.findings.filter((finding) => finding.type === type);
}

function makeItem(input: {
  id: string;
  cptCode: string;
  billedCents: number;
  serviceDate?: string;
  modifiers?: string[];
  description?: string;
  quantity?: number;
  providerType?: BillLineItem["providerType"];
  inNetwork?: boolean;
  isEmergency?: boolean;
}): BillLineItem {
  return {
    serviceDate: "2025-01-01",
    modifiers: [],
    description: `Service ${input.cptCode}`,
    quantity: 1,
    ...input,
  };
}

function auditItems(
  items: BillLineItem[],
  overrides: Partial<
    Pick<
      AuditBillInput,
      "billTitle" | "facilityName" | "isEmergency" | "facilityInNetwork"
    >
  > = {},
): BillAuditReport {
  return auditBill({
    billTitle: "Test bill",
    facilityName: "Test Hospital",
    items,
    ...overrides,
  });
}

// ── formatCents ──────────────────────────────────────────────────────────

describe("formatCents", () => {
  it("formats integer cents with grouping and two decimals", () => {
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(5)).toBe("$0.05");
    expect(formatCents(999)).toBe("$9.99");
    expect(formatCents(123450)).toBe("$1,234.50");
    expect(formatCents(948000)).toBe("$9,480.00");
    expect(formatCents(100000000)).toBe("$1,000,000.00");
    expect(formatCents(-12345)).toBe("-$123.45");
  });
});

// ── Sample bills end-to-end ──────────────────────────────────────────────

describe("sample bills", () => {
  it("audits the ER chest-pain bill with duplicate, unbundling, upcoding, and markup flags", () => {
    const report = auditSample("er-chest-pain");

    expect(report.billTitle).toBe("ER Visit — Chest Pain & CT Workup");
    expect(report.facilityName).toBe("St. Alder Regional Medical Center");
    expect(report.totalBilledCents).toBe(948000);
    expect(report.totalFlaggedOverchargeCents).toBe(827430);
    expect(report.totalFairTargetCents).toBe(120570);
    expect(report.totalFlaggedOverchargeCents).toBeLessThanOrEqual(
      report.totalBilledCents,
    );
    expect(report.findings).toHaveLength(22);

    // Duplicate CT head 70450 on the same date with no modifier.
    const ctDuplicate = findingsForLine(
      report,
      "er-70450-ct-head-b",
      "duplicate",
    );
    expect(ctDuplicate).toHaveLength(1);
    expect(ctDuplicate[0]).toMatchObject({
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 165000,
      medicareRefCents: null,
    });
    expect(findingsForLine(report, "er-70450-ct-head-a", "duplicate")).toHaveLength(
      0,
    );

    // Modifier 91 protects the repeat troponin from duplicate flagging.
    expect(
      findingsForLine(report, "er-84484-troponin-repeat", "duplicate"),
    ).toHaveLength(0);
    expect(
      findingsForLine(report, "er-84484-troponin-repeat", "markup"),
    ).toHaveLength(1);

    // Unbundled BMP alongside CMP.
    const bmpUnbundling = findingsForLine(
      report,
      "er-80048-bmp",
      "unbundling",
    );
    expect(bmpUnbundling).toHaveLength(1);
    expect(bmpUnbundling[0]).toMatchObject({
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 18500,
    });
    expect(bmpUnbundling[0]?.citation).toContain("80053/80048");

    // Unbundled venipuncture alongside IV push / ED services.
    const venipunctureUnbundling = findingsForLine(
      report,
      "er-36415-venipuncture",
      "unbundling",
    );
    expect(venipunctureUnbundling).toHaveLength(1);
    expect(venipunctureUnbundling[0]).toMatchObject({
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 9500,
    });
    expect(venipunctureUnbundling[0]?.explanation).toContain("96374");

    // Level-5 upcoding review, conservatively capped at the 99285→99284 delta.
    const upcoding = findingsForLine(report, "er-99285-ed-visit", "upcoding");
    expect(upcoding).toHaveLength(1);
    expect(upcoding[0]).toMatchObject({
      severity: "medium",
      medicareRefCents: 16885,
      fairTargetCents: 179760,
      estimatedOverchargeCents: 5240,
    });
    expect(upcoding[0]?.explanation).toContain("99284");
    expect(upcoding[0]?.explanation).toContain("$52.40");
    expect(upcoding[0]?.citation).toContain("99285");

    // High chargemaster markups.
    const markups = findingsOfType(report, "markup");
    expect(markups).toHaveLength(18);
    expect(markups.every((finding) => finding.severity === "high")).toBe(true);

    const ctMarkup = findingsForLine(report, "er-70450-ct-head-a", "markup")[0];
    expect(ctMarkup).toMatchObject({
      medicareRefCents: 10500,
      fairTargetCents: 21000,
      estimatedOverchargeCents: 144000,
    });
    expect(ctMarkup?.title).toContain("15.7x CMS Medicare");

    const edMarkup = findingsForLine(report, "er-99285-ed-visit", "markup")[0];
    expect(edMarkup).toMatchObject({
      fairTargetCents: 33770,
      estimatedOverchargeCents: 151230,
    });
    expect(edMarkup?.title).toContain("11.0x CMS Medicare");

    // No NSA issue on an in-network ER bill.
    expect(findingsOfType(report, "nsa")).toHaveLength(0);

    // The report totals equal the all-findings selection and never double-count.
    const selected = computeSelectedTotals(report, allFindingIds(report));
    expect(selected).toEqual({
      totalBilledCents: 948000,
      totalFairTargetCents: 120570,
      totalFlaggedOverchargeCents: 827430,
    });
  });

  it("audits the outpatient knee MRI bill with >6x MRI markup, duplicate G0463, and CBC unbundling", () => {
    const report = auditSample("knee-mri-outpatient");

    expect(report.totalBilledCents).toBe(462000);
    expect(report.totalFlaggedOverchargeCents).toBe(284028);
    expect(report.totalFairTargetCents).toBe(177972);
    expect(report.totalFlaggedOverchargeCents).toBeLessThanOrEqual(
      report.totalBilledCents,
    );
    expect(report.findings).toHaveLength(8);

    // Extreme MRI markup: $1,780 vs $200.22 Medicare = 8.9x.
    const mriMarkup = findingsForLine(
      report,
      "knee-73721-mri-knee",
      "markup",
    );
    expect(mriMarkup).toHaveLength(1);
    expect(mriMarkup[0]).toMatchObject({
      severity: "high",
      medicareRefCents: 20022,
      fairTargetCents: 40044,
      estimatedOverchargeCents: 137956,
    });
    expect(mriMarkup[0]?.title).toContain("8.9x CMS Medicare");
    expect(mriMarkup[0]?.explanation).toContain("$1,780.00");
    expect(mriMarkup[0]?.explanation).toContain("$200.22");

    // Duplicate G0463 facility fee on the same date with no modifier.
    const facilityDuplicate = findingsForLine(
      report,
      "knee-g0463-facility-b",
      "duplicate",
    );
    expect(facilityDuplicate).toHaveLength(1);
    expect(facilityDuplicate[0]).toMatchObject({
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 52000,
    });
    expect(
      findingsForLine(report, "knee-g0463-facility-a", "duplicate"),
    ).toHaveLength(0);

    // G0463 at $520 is 4.0x Medicare -> medium markup, not high.
    const facilityMarkup = findingsForLine(
      report,
      "knee-g0463-facility-a",
      "markup",
    )[0];
    expect(facilityMarkup).toMatchObject({
      severity: "medium",
      fairTargetCents: 25774,
      estimatedOverchargeCents: 26226,
    });
    expect(facilityMarkup?.title).toContain("4.0x CMS Medicare");

    // Unbundled CBC without differential alongside CBC with differential.
    const cbcUnbundling = findingsForLine(
      report,
      "knee-85027-cbc-no-diff",
      "unbundling",
    );
    expect(cbcUnbundling).toHaveLength(1);
    expect(cbcUnbundling[0]).toMatchObject({
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 17500,
    });
    expect(cbcUnbundling[0]?.citation).toContain("85025/85027");

    // The 99214 and 99213 lines are below the 3.5x markup threshold.
    expect(findingsForLine(report, "knee-99214-ortho-consult")).toHaveLength(0);
    expect(findingsForLine(report, "knee-99213-followup-a")).toHaveLength(0);
    expect(findingsForLine(report, "knee-99213-followup-b")).toHaveLength(0);

    expect(findingsOfType(report, "nsa")).toHaveLength(0);
    expect(
      computeSelectedTotals(report, allFindingIds(report)),
    ).toEqual({
      totalBilledCents: 462000,
      totalFairTargetCents: 177972,
      totalFlaggedOverchargeCents: 284028,
    });
  });

  it("audits the out-of-network anesthesia bill with a No Surprises Act finding", () => {
    const report = auditSample("oon-anesthesia-nsa");

    expect(report.totalBilledCents).toBe(615000);
    expect(report.totalFlaggedOverchargeCents).toBe(521516);
    expect(report.totalFairTargetCents).toBe(93484);
    expect(report.totalFlaggedOverchargeCents).toBeLessThanOrEqual(
      report.totalBilledCents,
    );
    expect(report.findings).toHaveLength(6);

    const nsaFindings = findingsOfType(report, "nsa");
    expect(nsaFindings).toHaveLength(1);
    expect(nsaFindings[0]).toMatchObject({
      lineItemId: "nsa-00840-anesthesia",
      severity: "high",
      medicareRefCents: 41000,
      fairTargetCents: 82000,
      estimatedOverchargeCents: 458000,
    });
    expect(nsaFindings[0]?.citation).toContain("149.110");
    expect(nsaFindings[0]?.citation).toContain("149.410");
    expect(nsaFindings[0]?.explanation).toContain("No Surprises Act");

    // The anesthesia line also triggers markup, with the same 200% fair target.
    const anesthesiaMarkup = findingsForLine(
      report,
      "nsa-00840-anesthesia",
      "markup",
    )[0];
    expect(anesthesiaMarkup).toMatchObject({
      severity: "high",
      fairTargetCents: 82000,
      estimatedOverchargeCents: 458000,
    });

    // Only the out-of-network anesthesia line triggers NSA; ancillary lines are in-network.
    expect(
      report.findings.filter(
        (finding) =>
          finding.type === "nsa" &&
          finding.lineItemId !== "nsa-00840-anesthesia",
      ),
    ).toHaveLength(0);

    expect(findingsOfType(report, "duplicate")).toHaveLength(0);
    expect(findingsOfType(report, "unbundling")).toHaveLength(0);
    expect(findingsOfType(report, "upcoding")).toHaveLength(0);
    expect(findingsOfType(report, "markup")).toHaveLength(5);

    expect(
      computeSelectedTotals(report, allFindingIds(report)),
    ).toEqual({
      totalBilledCents: 615000,
      totalFairTargetCents: 93484,
      totalFlaggedOverchargeCents: 521516,
    });
  });

  it("is deterministic for the same input", () => {
    const bill = requireSampleBill("er-chest-pain");
    const input: AuditBillInput = {
      billTitle: bill.title,
      facilityName: bill.facilityName,
      isEmergency: bill.isEmergency,
      facilityInNetwork: bill.facilityInNetwork,
      items: bill.items,
    };
    expect(auditBill(input)).toEqual(auditBill(input));
    expect(SAMPLE_BILLS).toHaveLength(3);
  });
});

// ── Rule 1: duplicates ───────────────────────────────────────────────────

describe("Rule 1 — duplicate charges", () => {
  it("flags a repeat (cptCode, serviceDate) without a distinct-service modifier", () => {
    const report = auditItems([
      makeItem({ id: "a", cptCode: "70450", billedCents: 10000 }),
      makeItem({ id: "b", cptCode: "70450", billedCents: 10000 }),
    ]);

    const duplicates = findingsOfType(report, "duplicate");
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]).toMatchObject({
      lineItemId: "b",
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 10000,
      medicareRefCents: null,
    });
    expect(report.totalFlaggedOverchargeCents).toBe(10000);
    expect(report.totalFairTargetCents).toBe(10000);
  });

  it("does not flag a repeat line carrying -59, -76, or any other distinct-service modifier", () => {
    for (const modifier of ["-59", "-76", "77", "XE", "XS", "XP", "XU"]) {
      const report = auditItems([
        makeItem({ id: "a", cptCode: "70450", billedCents: 10000 }),
        makeItem({
          id: "b",
          cptCode: "70450",
          billedCents: 10000,
          modifiers: [modifier],
        }),
      ]);

      expect(
        findingsOfType(report, "duplicate"),
        `modifier ${modifier} should suppress the duplicate flag`,
      ).toHaveLength(0);
    }
  });

  it("suppresses duplicate flagging for modifier 91 repeat clinical lab tests", () => {
    const report = auditItems([
      makeItem({ id: "troponin-1", cptCode: "84484", billedCents: 21000 }),
      makeItem({
        id: "troponin-2",
        cptCode: "84484",
        billedCents: 21000,
        modifiers: ["91"],
      }),
    ]);

    expect(findingsOfType(report, "duplicate")).toHaveLength(0);
    // Both lines still trigger markup, but neither is treated as a duplicate.
    expect(findingsForLine(report, "troponin-2", "duplicate")).toHaveLength(0);
    expect(findingsForLine(report, "troponin-2", "markup")).toHaveLength(1);
  });

  it("still flags a later unmodified repeat when an earlier repeat carries -59", () => {
    const report = auditItems([
      makeItem({ id: "a", cptCode: "70450", billedCents: 10000 }),
      makeItem({
        id: "b",
        cptCode: "70450",
        billedCents: 10000,
        modifiers: ["-59"],
      }),
      makeItem({ id: "c", cptCode: "70450", billedCents: 10000 }),
    ]);

    const duplicates = findingsOfType(report, "duplicate");
    expect(duplicates.map((finding) => finding.lineItemId)).toEqual(["c"]);
  });

  it("does not flag the same code on different dates", () => {
    const report = auditItems([
      makeItem({
        id: "a",
        cptCode: "70450",
        serviceDate: "2025-01-01",
        billedCents: 10000,
      }),
      makeItem({
        id: "b",
        cptCode: "70450",
        serviceDate: "2025-01-02",
        billedCents: 10000,
      }),
    ]);

    expect(findingsOfType(report, "duplicate")).toHaveLength(0);
  });
});

// ── Rule 2: NCCI unbundling ──────────────────────────────────────────────

describe("Rule 2 — NCCI unbundling", () => {
  it("flags 85027 when 85025 is billed on the same date", () => {
    const report = auditItems([
      makeItem({ id: "cbc-diff", cptCode: "85025", billedCents: 1000 }),
      makeItem({ id: "cbc-no-diff", cptCode: "85027", billedCents: 900 }),
    ]);

    const unbundling = findingsForLine(report, "cbc-no-diff", "unbundling");
    expect(unbundling).toHaveLength(1);
    expect(unbundling[0]).toMatchObject({
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 900,
      medicareRefCents: 647,
    });
    expect(unbundling[0]?.citation).toContain("85025/85027");
    expect(findingsForLine(report, "cbc-diff", "unbundling")).toHaveLength(0);
    expect(report.totalFlaggedOverchargeCents).toBe(900);
  });

  it("flags 80048 when 80053 is billed on the same date", () => {
    const report = auditItems([
      makeItem({ id: "cmp", cptCode: "80053", billedCents: 1000 }),
      makeItem({ id: "bmp", cptCode: "80048", billedCents: 950 }),
    ]);

    const unbundling = findingsForLine(report, "bmp", "unbundling");
    expect(unbundling).toHaveLength(1);
    expect(unbundling[0]).toMatchObject({
      severity: "high",
      fairTargetCents: 0,
      estimatedOverchargeCents: 950,
      medicareRefCents: 846,
    });
    expect(unbundling[0]?.citation).toContain("80053/80048");
  });

  it("allows a documented distinct service with modifier 59 or XE", () => {
    for (const modifier of ["59", "XE"]) {
      const report = auditItems([
        makeItem({ id: "cbc-diff", cptCode: "85025", billedCents: 1000 }),
        makeItem({
          id: "cbc-no-diff",
          cptCode: "85027",
          billedCents: 900,
          modifiers: [modifier],
        }),
      ]);

      expect(
        findingsOfType(report, "unbundling"),
        `modifier ${modifier} should override the NCCI edit`,
      ).toHaveLength(0);
    }
  });

  it("does not flag components billed on different dates", () => {
    const report = auditItems([
      makeItem({
        id: "cbc-diff",
        cptCode: "85025",
        serviceDate: "2025-01-01",
        billedCents: 1000,
      }),
      makeItem({
        id: "cbc-no-diff",
        cptCode: "85027",
        serviceDate: "2025-01-02",
        billedCents: 900,
      }),
    ]);

    expect(findingsOfType(report, "unbundling")).toHaveLength(0);
  });
});

// ── Rule 3: No Surprises Act ─────────────────────────────────────────────

describe("Rule 3 — No Surprises Act protection", () => {
  it("flags an out-of-network ancillary provider at an in-network facility", () => {
    const report = auditItems(
      [
        makeItem({
          id: "oon-ct",
          cptCode: "70450",
          billedCents: 50000,
          providerType: "ancillary",
          inNetwork: false,
          isEmergency: false,
        }),
      ],
      { isEmergency: false, facilityInNetwork: true },
    );

    const nsa = findingsOfType(report, "nsa");
    expect(nsa).toHaveLength(1);
    expect(nsa[0]).toMatchObject({
      lineItemId: "oon-ct",
      severity: "high",
      medicareRefCents: 10500,
      fairTargetCents: 21000,
      estimatedOverchargeCents: 29000,
    });
    expect(nsa[0]?.citation).toContain("No Surprises Act");
    expect(nsa[0]?.citation).toContain("149");
  });

  it("uses a 35% of billed fallback when no CMS benchmark exists", () => {
    const report = auditItems(
      [
        makeItem({
          id: "unknown-code",
          cptCode: "99999",
          billedCents: 10000,
          providerType: "ancillary",
          inNetwork: false,
          isEmergency: false,
        }),
      ],
      { isEmergency: false, facilityInNetwork: true },
    );

    const nsa = findingsOfType(report, "nsa");
    expect(nsa).toHaveLength(1);
    expect(nsa[0]).toMatchObject({
      medicareRefCents: null,
      fairTargetCents: 3500,
      estimatedOverchargeCents: 6500,
      severity: "high",
    });
    expect(nsa[0]?.explanation).toContain("35%");
  });

  it("caps the NSA fair target at billedCents and triggers for emergency care", () => {
    const report = auditItems(
      [
        makeItem({
          id: "oon-er-doc",
          cptCode: "70450",
          billedCents: 15000,
          providerType: "physician",
          inNetwork: false,
          isEmergency: true,
        }),
      ],
      { isEmergency: false, facilityInNetwork: false },
    );

    const nsa = findingsOfType(report, "nsa");
    expect(nsa).toHaveLength(1);
    // 200% of $105 = $210, capped at the $150 billed amount.
    expect(nsa[0]).toMatchObject({
      fairTargetCents: 15000,
      estimatedOverchargeCents: 0,
    });
  });

  it("does not trigger for an out-of-network physician in a non-emergency, out-of-network setting", () => {
    const report = auditItems(
      [
        makeItem({
          id: "oon-doc",
          cptCode: "70450",
          billedCents: 10000,
          providerType: "physician",
          inNetwork: false,
          isEmergency: false,
        }),
      ],
      { isEmergency: false, facilityInNetwork: true },
    );

    expect(findingsOfType(report, "nsa")).toHaveLength(0);
  });

  it("triggers when the visit itself is flagged as emergency care", () => {
    const report = auditItems(
      [
        makeItem({
          id: "oon-emergency",
          cptCode: "70450",
          billedCents: 10000,
          providerType: "ancillary",
          inNetwork: false,
          isEmergency: false,
        }),
      ],
      { isEmergency: true, facilityInNetwork: false },
    );

    expect(findingsOfType(report, "nsa")).toHaveLength(1);
  });
});

// ── Rule 4: markup ───────────────────────────────────────────────────────

describe("Rule 4 — extreme chargemaster markup", () => {
  // 70450 benchmark = $105.00; 3.5x threshold = round(367.50) = $367.50.
  it("applies the strict 3.5x threshold and a 200% fair target", () => {
    const atThreshold = auditItems([
      makeItem({ id: "at", cptCode: "70450", billedCents: 36750 }),
    ]);
    expect(findingsOfType(atThreshold, "markup")).toHaveLength(0);

    const justOver = auditItems([
      makeItem({ id: "over", cptCode: "70450", billedCents: 36751 }),
    ]);
    const markup = findingsOfType(justOver, "markup")[0];
    expect(markup).toMatchObject({
      severity: "medium",
      medicareRefCents: 10500,
      fairTargetCents: 21000,
      estimatedOverchargeCents: 15751,
    });
    expect(markup?.title).toContain("3.5x CMS Medicare");
  });

  it("sets severity high at exactly 5x and medium just below 5x", () => {
    const belowFive = auditItems([
      makeItem({ id: "below", cptCode: "70450", billedCents: 52499 }),
    ]);
    expect(findingsOfType(belowFive, "markup")[0]?.severity).toBe("medium");

    const atFive = auditItems([
      makeItem({ id: "five", cptCode: "70450", billedCents: 52500 }),
    ]);
    const high = findingsOfType(atFive, "markup")[0];
    expect(high?.severity).toBe("high");
    expect(high?.title).toContain("5.0x CMS Medicare");
    expect(high?.fairTargetCents).toBe(21000);
    expect(high?.estimatedOverchargeCents).toBe(31500);
  });

  it("scales the benchmark and threshold by quantity", () => {
    const report = auditItems([
      makeItem({
        id: "two-ct",
        cptCode: "70450",
        quantity: 2,
        billedCents: 73501,
      }),
    ]);

    const markup = findingsOfType(report, "markup")[0];
    expect(markup).toMatchObject({
      medicareRefCents: 21000,
      fairTargetCents: 42000,
      estimatedOverchargeCents: 31501,
      severity: "medium",
    });
    expect(markup?.explanation).toContain("2 units");
  });

  it("does not flag codes without a benchmark", () => {
    const report = auditItems([
      makeItem({ id: "unknown", cptCode: "99999", billedCents: 1000000 }),
    ]);
    expect(findingsOfType(report, "markup")).toHaveLength(0);
  });
});

// ── Rule 5: upcoding ─────────────────────────────────────────────────────

describe("Rule 5 — Level 5 ER upcoding review", () => {
  it("adds a medium finding and conservatively caps the premium at the 99285–99284 delta", () => {
    const report = auditItems([
      makeItem({ id: "er5", cptCode: "99285", billedCents: 185000 }),
    ]);

    const upcoding = findingsOfType(report, "upcoding")[0];
    expect(upcoding).toMatchObject({
      severity: "medium",
      medicareRefCents: 16885,
      fairTargetCents: 179760,
      estimatedOverchargeCents: 5240,
    });
    expect(upcoding?.explanation).toContain("UB-04");
    expect(upcoding?.explanation).toContain("99284");
    expect(upcoding?.citation).toContain("99284");
  });

  it("caps the premium at the amount billed above the Level 4 benchmark", () => {
    const report = auditItems([
      makeItem({ id: "er5", cptCode: "99285", billedCents: 13000 }),
    ]);

    const upcoding = findingsOfType(report, "upcoding")[0];
    // $130.00 billed - $116.45 Level 4 benchmark = $13.55, below the $52.40 delta.
    expect(upcoding?.estimatedOverchargeCents).toBe(1355);
    expect(upcoding?.fairTargetCents).toBe(11645);
  });

  it("returns zero premium when the charge is already at or below the Level 4 benchmark", () => {
    const report = auditItems([
      makeItem({ id: "er5", cptCode: "99285", billedCents: 10000 }),
    ]);

    const upcoding = findingsOfType(report, "upcoding")[0];
    expect(upcoding).toBeDefined();
    expect(upcoding).toMatchObject({
      severity: "medium",
      estimatedOverchargeCents: 0,
      fairTargetCents: 10000,
    });
  });

  it("does not add an upcoding finding for 99284 or 99283", () => {
    const report = auditItems([
      makeItem({ id: "er4", cptCode: "99284", billedCents: 20000 }),
      makeItem({ id: "er3", cptCode: "99283", billedCents: 20000 }),
    ]);
    expect(findingsOfType(report, "upcoding")).toHaveLength(0);
  });
});

// ── Anti-double-counting invariant ───────────────────────────────────────

describe("anti-double-counting invariant and computeSelectedTotals", () => {
  function buildOverlapReport(): BillAuditReport {
    return auditItems(
      [
        makeItem({
          id: "oon-er-a",
          cptCode: "99285",
          billedCents: 185000,
          providerType: "physician",
          inNetwork: false,
          isEmergency: true,
        }),
        makeItem({
          id: "oon-er-b",
          cptCode: "99285",
          billedCents: 185000,
          providerType: "physician",
          inNetwork: false,
          isEmergency: true,
        }),
      ],
      { isEmergency: true, facilityInNetwork: true },
    );
  }

  it("caps each line's combined reduction at billedCents and never sums overlapping flags", () => {
    const report = buildOverlapReport();

    // First line: NSA + markup + upcoding. Second: duplicate + NSA + markup + upcoding.
    expect(findingsForLine(report, "oon-er-a")).toHaveLength(3);
    expect(findingsForLine(report, "oon-er-b")).toHaveLength(4);
    expect(report.findings).toHaveLength(7);

    expect(report.totalBilledCents).toBe(370000);
    // Line A strongest = $1,512.30 (NSA/markup tie); line B strongest = $1,850.00 (duplicate).
    expect(report.totalFlaggedOverchargeCents).toBe(336230);
    expect(report.totalFairTargetCents).toBe(33770);
    expect(report.totalFlaggedOverchargeCents).toBeLessThanOrEqual(
      report.totalBilledCents,
    );
    expect(
      report.totalFairTargetCents + report.totalFlaggedOverchargeCents,
    ).toBe(report.totalBilledCents);

    // A naive sum would have been $8,004.00, far above the $3,700.00 billed total.
    const naiveSum = report.findings.reduce(
      (total, finding) => total + finding.estimatedOverchargeCents,
      0,
    );
    expect(naiveSum).toBe(800400);
    expect(report.totalFlaggedOverchargeCents).toBeLessThan(naiveSum);
  });

  it("recalculates exact totals as findings are toggled on and off", () => {
    const report = buildOverlapReport();
    const ids = (predicate: (finding: AuditFinding) => boolean): Set<string> =>
      new Set(report.findings.filter(predicate).map((finding) => finding.id));

    expect(computeSelectedTotals(report, new Set())).toEqual({
      totalBilledCents: 370000,
      totalFairTargetCents: 370000,
      totalFlaggedOverchargeCents: 0,
    });

    // Upcoding alone: $52.40 on each line.
    expect(
      computeSelectedTotals(
        report,
        ids((finding) => finding.type === "upcoding"),
      ),
    ).toEqual({
      totalBilledCents: 370000,
      totalFairTargetCents: 359520,
      totalFlaggedOverchargeCents: 10480,
    });

    // Markup alone: $1,512.30 on each line.
    expect(
      computeSelectedTotals(
        report,
        ids((finding) => finding.type === "markup"),
      ),
    ).toEqual({
      totalBilledCents: 370000,
      totalFairTargetCents: 67540,
      totalFlaggedOverchargeCents: 302460,
    });

    // Duplicate alone: full $1,850.00 repeat charge.
    expect(
      computeSelectedTotals(
        report,
        ids((finding) => finding.type === "duplicate"),
      ),
    ).toEqual({
      totalBilledCents: 370000,
      totalFairTargetCents: 185000,
      totalFlaggedOverchargeCents: 185000,
    });

    // All findings: line A takes max($1,512.30, $52.40), line B takes the $1,850 duplicate.
    expect(computeSelectedTotals(report, allFindingIds(report))).toEqual({
      totalBilledCents: 370000,
      totalFairTargetCents: 33770,
      totalFlaggedOverchargeCents: 336230,
    });

    // Deselecting the duplicate drops line B to its next-strongest remedy.
    const withoutDuplicate = new Set(
      Array.from(allFindingIds(report)).filter(
        (id) => !id.endsWith(":duplicate"),
      ),
    );
    expect(computeSelectedTotals(report, withoutDuplicate)).toEqual({
      totalBilledCents: 370000,
      totalFairTargetCents: 67540,
      totalFlaggedOverchargeCents: 302460,
    });

    // Unknown IDs are ignored.
    expect(
      computeSelectedTotals(report, new Set(["does-not-exist"])),
    ).toEqual({
      totalBilledCents: 370000,
      totalFairTargetCents: 370000,
      totalFlaggedOverchargeCents: 0,
    });
  });

  it("caps synthetic overlapping reductions at the line's billed amount", () => {
    const item = makeItem({ id: "line-1", cptCode: "70450", billedCents: 150 });
    const report: BillAuditReport = {
      billTitle: "Synthetic",
      facilityName: "Test",
      items: [item],
      findings: [
        {
          id: "line-1:a",
          lineItemId: "line-1",
          type: "markup",
          severity: "high",
          title: "A",
          explanation: "A",
          citation: "A",
          medicareRefCents: null,
          fairTargetCents: 50,
          estimatedOverchargeCents: 100,
        },
        {
          id: "line-1:b",
          lineItemId: "line-1",
          type: "nsa",
          severity: "high",
          title: "B",
          explanation: "B",
          citation: "B",
          medicareRefCents: null,
          fairTargetCents: 0,
          estimatedOverchargeCents: 999,
        },
      ],
      totalBilledCents: 150,
      totalFairTargetCents: 150,
      totalFlaggedOverchargeCents: 0,
    };

    expect(
      computeSelectedTotals(report, new Set(["line-1:a", "line-1:b"])),
    ).toEqual({
      totalBilledCents: 150,
      totalFairTargetCents: 0,
      totalFlaggedOverchargeCents: 150,
    });
  });
});

// ── CSV / TSV parser ─────────────────────────────────────────────────────

describe("parseCsvBill", () => {
  it("parses a messy comma-separated bill with preamble, quotes, BOM, and total row", () => {
    const csv = `\uFEFFPatient: Jane Doe\n\nService Date,CPT/HCPCS,Modifiers,Service Description,Units,Amount ($)\n03/14/2025,99285,,Emergency department visit level 5,1,"$1,850.00"\n2025-03-14,70450,-59,CT head without contrast,1,"$1,650.00"\n2025-03-14,80053,"59, XE","Comprehensive metabolic panel, 14 tests",2,"$320.00"\nTotal,,,,,"$3,820.00"\n`;

    const { items } = parseCsvBill(csv);
    expect(items).toHaveLength(3);

    expect(items[0]).toEqual({
      id: "csv-1",
      serviceDate: "2025-03-14",
      cptCode: "99285",
      modifiers: [],
      description: "Emergency department visit level 5",
      quantity: 1,
      billedCents: 185000,
    });
    expect(items[1]).toEqual({
      id: "csv-2",
      serviceDate: "2025-03-14",
      cptCode: "70450",
      modifiers: ["59"],
      description: "CT head without contrast",
      quantity: 1,
      billedCents: 165000,
    });
    expect(items[2]).toEqual({
      id: "csv-3",
      serviceDate: "2025-03-14",
      cptCode: "80053",
      modifiers: ["59", "XE"],
      description: "Comprehensive metabolic panel, 14 tests",
      quantity: 2,
      billedCents: 32000,
    });
  });

  it("parses tab-separated bills with flexible headers", () => {
    const tsv = `DOS\tCode\tMod\tDescription\tQty\tBilled\n2025-04-08\tG0463\t\tHospital outpatient clinic visit - facility fee\t1\t$520.00\n2025-04-22\t73721\t\tMRI left knee without contrast\t1\t$1,780.00\n`;

    const { items } = parseCsvBill(tsv);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      serviceDate: "2025-04-08",
      cptCode: "G0463",
      modifiers: [],
      description: "Hospital outpatient clinic visit - facility fee",
      quantity: 1,
      billedCents: 52000,
    });
    expect(items[1]).toMatchObject({
      serviceDate: "2025-04-22",
      cptCode: "73721",
      quantity: 1,
      billedCents: 178000,
    });
  });

  it("falls back to tabs when a comma-containing preamble precedes a TSV header", () => {
    const tsv = `Patient: Jane Doe, Account: 12345\nDOS\tCPT\tDescription\tQty\tBilled\n2025-01-01\t70450\tCT head\t1\t$1,650.00\n`;

    const { items } = parseCsvBill(tsv);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      cptCode: "70450",
      description: "CT head",
      billedCents: 165000,
    });
  });

  it("recovers an unquoted thousands separator in the amount column", () => {
    const csv = `date,cpt,description,qty,amount\n2025-01-02,70450,CT head,1,$1,650.00\n`;

    const { items } = parseCsvBill(csv);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      serviceDate: "2025-01-02",
      cptCode: "70450",
      description: "CT head",
      quantity: 1,
      billedCents: 165000,
    });
  });

  it("handles minimal headers, missing optional columns, and exact cents", () => {
    const csv = `Dos,Procedure Code,Charge\n2025-05-01,99213,310\n2025-05-02,99214,$1,234.56\n`;

    const { items } = parseCsvBill(csv);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      serviceDate: "2025-05-01",
      cptCode: "99213",
      modifiers: [],
      description: "Itemized charge",
      quantity: 1,
      billedCents: 31000,
    });
    expect(items[1]).toMatchObject({
      serviceDate: "2025-05-02",
      cptCode: "99214",
      billedCents: 123456,
    });
  });

  it("rounds fractional dollars to exact integer cents without drift", () => {
    const csv = `date,code,description,qty,amount\n2025-01-01,85025,CBC,1,$0.10\n2025-01-01,85027,CBC no diff,1,$0.29\n2025-01-01,80053,CMP,1,$1,234.56\n`;

    const { items } = parseCsvBill(csv);
    expect(items.map((item) => item.billedCents)).toEqual([10, 29, 123456]);
    expect(items.every((item) => Number.isInteger(item.billedCents))).toBe(true);
  });

  it("returns an empty result for empty or headerless text", () => {
    const empty = { items: [], credits: [], unrecognizedLines: [] };
    expect(parseCsvBill("")).toEqual(empty);
    expect(parseCsvBill("   \n\t\n")).toEqual(empty);
    expect(parseCsvBill("hello,world\nfoo,bar\n")).toEqual(empty);
  });
});

// ── Raw text parser ──────────────────────────────────────────────────────

describe("parseRawBillText", () => {
  const raw = `St. Alder Regional Medical Center — Itemized Statement
Patient: Jane Doe   Account: A-12345

03/14/2025  99285  Emergency department visit, level 5  $1,850.00
2025-03-14  70450  CT head without contrast  $1,650.00
2025-03-14  70450  CT head without contrast  $1,650.00
2025-03-14  G0463  Hospital outpatient clinic visit - facility fee  $520.00
70450 CT head without contrast 1,650.00
2025-03-14 80053 Comprehensive metabolic panel $320.00
Total $9,480.00`;

  it("extracts CPT/HCPCS lines with dates, descriptions, and integer cents", () => {
    const { items } = parseRawBillText(raw);
    expect(items).toHaveLength(6);

    expect(items[0]).toEqual({
      id: "raw-1",
      serviceDate: "2025-03-14",
      cptCode: "99285",
      modifiers: [],
      description: "Emergency department visit, level 5",
      quantity: 1,
      billedCents: 185000,
    });
    expect(items[1]).toMatchObject({
      serviceDate: "2025-03-14",
      cptCode: "70450",
      description: "CT head without contrast",
      quantity: 1,
      billedCents: 165000,
    });
    expect(items[2]).toMatchObject({
      cptCode: "70450",
      billedCents: 165000,
    });
    expect(items[3]).toMatchObject({
      serviceDate: "2025-03-14",
      cptCode: "G0463",
      description: "Hospital outpatient clinic visit - facility fee",
      billedCents: 52000,
    });
    // No date on this line: serviceDate is empty, amount is still parsed.
    expect(items[4]).toMatchObject({
      serviceDate: "",
      cptCode: "70450",
      description: "CT head without contrast",
      billedCents: 165000,
    });
    expect(items[5]).toMatchObject({
      serviceDate: "2025-03-14",
      cptCode: "80053",
      description: "Comprehensive metabolic panel",
      billedCents: 32000,
    });
  });

  it("normalizes lowercase HCPCS codes and ignores lines without both code and amount", () => {
    const text = `2025-06-01 g0463 Clinic facility fee $520.00
99285 Emergency visit without a dollar amount
Just a summary line $9,480.00
- 2025-06-02 93005 ECG tracing only 28.00
Total $1,850.00
Total for 99285 $1,850.00`;

    const { items } = parseRawBillText(text);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      cptCode: "G0463",
      serviceDate: "2025-06-01",
      description: "Clinic facility fee",
      billedCents: 52000,
    });
    expect(items[1]).toMatchObject({
      cptCode: "93005",
      serviceDate: "2025-06-02",
      description: "ECG tracing only",
      billedCents: 2800,
    });
  });

  it("extracts amounts with and without a leading dollar sign and supports M/D/YYYY dates", () => {
    const text = `3/4/2025 70450 CT head $1,650.00
3/4/2025 85025 CBC 7.77
3/4/2025 80053 CMP $1,234.56`;

    const { items } = parseRawBillText(text);
    expect(items.map((item) => item.billedCents)).toEqual([165000, 777, 123456]);
    expect(items.map((item) => item.serviceDate)).toEqual([
      "2025-03-04",
      "2025-03-04",
      "2025-03-04",
    ]);
  });

  it("returns an empty result when no billable, credit, or unrecognized dollar lines exist", () => {
    const empty = { items: [], credits: [], unrecognizedLines: [] };
    expect(parseRawBillText("")).toEqual(empty);
    expect(parseRawBillText("No codes or charges here.\nTotal $100.00")).toEqual(
      empty,
    );
  });
});

// ── Undated charges and partial-import warning preservation ──────────────

describe("undated charges and import warnings", () => {
  it("never classifies two undated charges as confirmed duplicates or unbundled procedures", () => {
    const report = auditItems([
      makeItem({
        id: "undated-a",
        serviceDate: "",
        cptCode: "85025",
        billedCents: 1000,
      }),
      makeItem({
        id: "undated-b",
        serviceDate: "",
        cptCode: "85025",
        billedCents: 1000,
      }),
      makeItem({
        id: "undated-c",
        serviceDate: "",
        cptCode: "85027",
        billedCents: 900,
      }),
    ]);

    expect(findingsOfType(report, "duplicate")).toHaveLength(0);
    expect(findingsOfType(report, "unbundling")).toHaveLength(0);
  });

  it("preserves partial-import warnings in letters, phone scripts, and JSON receipts", () => {
    const bill = requireSampleBill("er-chest-pain");
    const warning =
      'Excluded 1 credit/adjustment line totaling -$200.00; credits are never counted as positive charges.';
    const exclusions = [
      {
        kind: "dismissed-unrecognized" as const,
        description: "Supplies",
        amountCents: 5500,
        reason: "Dismissed during Import Review",
      },
    ];
    const report = auditBill({
      billTitle: bill.title,
      facilityName: bill.facilityName,
      isEmergency: bill.isEmergency,
      facilityInNetwork: bill.facilityInNetwork,
      items: bill.items,
      importWarnings: [warning],
      importExclusions: exclusions,
      totalBasis: "reviewed-subtotal",
    });
    const allIds = allFindingIds(report);

    expect(report.importWarnings).toEqual([warning]);
    expect(report.importExclusions).toEqual(exclusions);
    expect(report.totalBasis).toBe("reviewed-subtotal");

    const letter = generateDisputeLetter(report, allIds, {
      patientName: "Jordan Avery",
      accountNumber: "SA-10001",
      visitDate: "2025-03-14",
    });
    expect(letter).toContain("IMPORT REVIEW NOTES");
    expect(letter).toContain(warning);
    expect(letter).toContain("reviewed subtotal");
    expect(letter).toContain("Reviewed subtotal:");
    expect(letter).toContain("not a complete statement total");

    const script = generatePhoneScript(report, allIds);
    const points = script.talkingPoints.join("\n");
    expect(points).toContain(warning);
    expect(points).toContain("reviewed charges total");
    expect(points).toContain("not a complete statement total");

    const receipt = JSON.parse(buildAuditReceiptJson(report, allIds)) as {
      importWarnings: string[];
      importExclusions: typeof exclusions;
      totalBasis: string;
      totalBasisLabel: string;
    };
    expect(receipt.importWarnings).toEqual([warning]);
    expect(receipt.importExclusions).toEqual(exclusions);
    expect(receipt.totalBasis).toBe("reviewed-subtotal");
    expect(receipt.totalBasisLabel).toContain("not a complete statement total");
  });
});

// ── Letter, phone script, and receipt generation ─────────────────────────

describe("generateDisputeLetter", () => {
  const report = auditSample("knee-mri-outpatient");
  const meta = {
    patientName: "Jordan Avery",
    accountNumber: "CR-88421",
    visitDate: "2025-04-08",
  };

  const duplicateFinding = findingsForLine(
    report,
    "knee-g0463-facility-b",
    "duplicate",
  )[0];
  const mriFinding = findingsForLine(
    report,
    "knee-73721-mri-knee",
    "markup",
  )[0];

  if (!duplicateFinding || !mriFinding) {
    throw new Error("Expected knee sample findings are missing");
  }

  it("writes a ready-to-mail letter for the selected duplicate finding only", () => {
    const letter = generateDisputeLetter(
      report,
      new Set([duplicateFinding.id]),
      meta,
    );

    expect(letter).toContain("Itemized Billing Dispute & Reduction Request");
    expect(letter).toContain("Jordan Avery");
    expect(letter).toContain("CR-88421");
    expect(letter).toContain("Cedar Ridge Orthopedic Hospital");
    expect(letter).toContain("2025-04-08");
    expect(letter).toContain("CPT G0463");
    expect(letter).toContain("$520.00");
    expect(letter).toContain("Duplicate charge");
    expect(letter).toContain("NCCI");
    expect(letter).toContain("30-day");
    expect(letter).toContain("UB-04");
    expect(letter).toContain("Total billed: $4,620.00");
    expect(letter).toContain("Total disputed reduction requested: $520.00");
    expect(letter).toContain("Fair target after selected reductions: $4,100.00");
    expect(letter).toContain("Selected findings: 1 across 1 line item");

    // Unselected MRI finding is not included.
    expect(letter).not.toContain("73721");
    expect(letter).not.toContain("$1,780.00");
    expect(letter).not.toContain("Extreme chargemaster markup");
  });

  it("reflects toggling to the MRI markup finding only", () => {
    const letter = generateDisputeLetter(
      report,
      new Set([mriFinding.id]),
      meta,
    );

    expect(letter).toContain("CPT 73721");
    expect(letter).toContain("$1,780.00");
    expect(letter).toContain("8.9x CMS Medicare");
    expect(letter).toContain("CMS Medicare");
    expect(letter).toContain("Total disputed reduction requested: $1,379.56");
    expect(letter).toContain("Fair target after selected reductions: $3,240.44");
    expect(letter).not.toContain("G0463");
    expect(letter).not.toContain("$520.00");
    expect(letter).not.toContain("Duplicate charge");
  });

  it("combines selected findings and totals exactly", () => {
    const letter = generateDisputeLetter(
      report,
      new Set([duplicateFinding.id, mriFinding.id]),
      meta,
    );

    expect(letter).toContain("CPT G0463");
    expect(letter).toContain("CPT 73721");
    expect(letter).toContain("Total disputed reduction requested: $1,899.56");
    expect(letter).toContain("Fair target after selected reductions: $2,720.44");
    expect(letter).toContain("Selected findings: 2 across 2 line items");
  });

  it("does not double-count overlapping findings on the same line", () => {
    const erReport = auditSample("er-chest-pain");
    const edMarkup = findingsForLine(erReport, "er-99285-ed-visit", "markup")[0];
    const edUpcoding = findingsForLine(
      erReport,
      "er-99285-ed-visit",
      "upcoding",
    )[0];

    if (!edMarkup || !edUpcoding) {
      throw new Error("Expected ER findings are missing");
    }

    const letter = generateDisputeLetter(
      erReport,
      new Set([edMarkup.id, edUpcoding.id]),
      {
        patientName: "Jordan Avery",
        accountNumber: "SA-10001",
        visitDate: "2025-03-14",
      },
    );

    // $1,512.30 markup reduction, not $1,512.30 + $52.40.
    expect(letter).toContain("Total disputed reduction requested: $1,512.30");
    expect(letter).toContain("This line has 2 selected findings");
    expect(letter).toContain("not added together");
    expect(letter).not.toContain("$1,564.70");
  });
});

describe("generatePhoneScript", () => {
  const kneeReport = auditSample("knee-mri-outpatient");
  const duplicateFinding = findingsForLine(
    kneeReport,
    "knee-g0463-facility-b",
    "duplicate",
  )[0];
  const mriFinding = findingsForLine(
    kneeReport,
    "knee-73721-mri-knee",
    "markup",
  )[0];

  if (!duplicateFinding || !mriFinding) {
    throw new Error("Expected knee sample findings are missing");
  }

  it("tailors the opening, talking points, rebuttals, and closing to the selected finding", () => {
    const script = generatePhoneScript(
      kneeReport,
      new Set([duplicateFinding.id]),
    );

    expect(script.opening).toContain("Outpatient Knee MRI & Ortho Follow-up");
    expect(script.opening).toContain("Cedar Ridge Orthopedic Hospital");
    expect(script.opening).toContain("$520.00 correction");

    const points = script.talkingPoints.join("\n");
    expect(points).toContain("Bottom line");
    expect(points).toContain("Duplicate charge");
    expect(points).toContain("CPT G0463 on 2025-04-08");
    expect(points).toContain("$520.00");
    expect(points).not.toContain("73721");
    expect(points).not.toContain("Extreme chargemaster markup");

    expect(
      script.rebuttals.some((rebuttal) => rebuttal.response.includes("G0463")),
    ).toBe(true);
    expect(
      script.rebuttals.some((rebuttal) =>
        rebuttal.objection.toLowerCase().includes("chargemaster"),
      ),
    ).toBe(false);
    expect(script.closing).toContain("$520.00");
    expect(script.closing).toContain("30-day");
  });

  it("changes totals and talking points when toggled to the MRI markup finding", () => {
    const script = generatePhoneScript(kneeReport, new Set([mriFinding.id]));

    expect(script.opening).toContain("$1,379.56 correction");

    const points = script.talkingPoints.join("\n");
    expect(points).toContain("Extreme chargemaster markup");
    expect(points).toContain("CPT 73721 on 2025-04-22");
    expect(points).toContain("$1,379.56");
    expect(points).not.toContain("G0463");
    expect(points).not.toContain("Duplicate charge");

    expect(
      script.rebuttals.some(
        (rebuttal) =>
          rebuttal.objection.includes("chargemaster") &&
          rebuttal.response.includes("8.9x CMS Medicare") &&
          rebuttal.response.includes("$400.44"),
      ),
    ).toBe(true);
    expect(
      script.rebuttals.some((rebuttal) => rebuttal.response.includes("G0463")),
    ).toBe(false);
    expect(script.closing).toContain("$1,379.56");
  });

  it("combines both selected findings and reconciles to the exact total", () => {
    const script = generatePhoneScript(
      kneeReport,
      new Set([duplicateFinding.id, mriFinding.id]),
    );

    expect(script.opening).toContain("$1,899.56 correction");
    const points = script.talkingPoints.join("\n");
    expect(points).toContain("Duplicate charge — $520.00");
    expect(points).toContain("Extreme chargemaster markup — $1,379.56");
    expect(points).toContain("CPT G0463");
    expect(points).toContain("CPT 73721");
    expect(points).toContain("$1,899.56");
    expect(script.closing).toContain("$1,899.56");
  });

  it("uses NSA-specific talking points and a balance-billing rebuttal for the anesthesia bill", () => {
    const nsaReport = auditSample("oon-anesthesia-nsa");
    const nsaFinding = findingsOfType(nsaReport, "nsa")[0];

    if (!nsaFinding) {
      throw new Error("Expected NSA finding is missing");
    }

    const script = generatePhoneScript(nsaReport, new Set([nsaFinding.id]));

    expect(script.opening).toContain("$4,580.00 correction");
    const points = script.talkingPoints.join("\n");
    expect(points).toContain("No Surprises Act");
    expect(points).toContain("CPT 00840 on 2025-05-18");
    expect(points).toContain("$4,580.00");

    expect(
      script.rebuttals.some(
        (rebuttal) =>
          rebuttal.objection.includes("out-of-network") &&
          rebuttal.response.includes("45 CFR § 149") &&
          rebuttal.response.includes("00840"),
      ),
    ).toBe(true);
  });

  it("does not double-count overlapping findings in the phone script", () => {
    const erReport = auditSample("er-chest-pain");
    const edMarkup = findingsForLine(erReport, "er-99285-ed-visit", "markup")[0];
    const edUpcoding = findingsForLine(
      erReport,
      "er-99285-ed-visit",
      "upcoding",
    )[0];

    if (!edMarkup || !edUpcoding) {
      throw new Error("Expected ER findings are missing");
    }

    const script = generatePhoneScript(
      erReport,
      new Set([edMarkup.id, edUpcoding.id]),
    );

    expect(script.opening).toContain("$1,512.30 correction");
    const points = script.talkingPoints.join("\n");
    expect(points).toContain("Extreme chargemaster markup — $1,512.30");
    expect(points).toContain("Also selected, but not added twice");
    expect(points).toContain("CPT 99285 on 2025-03-14 (Level-of-service upcoding review)");
    expect(points).toContain("$1,512.30");
    expect(points).not.toContain("$1,564.70");
  });
});

describe("buildAuditReceiptJson", () => {
  const report = auditSample("knee-mri-outpatient");
  const duplicateFinding = findingsForLine(
    report,
    "knee-g0463-facility-b",
    "duplicate",
  )[0];
  const mriFinding = findingsForLine(
    report,
    "knee-73721-mri-knee",
    "markup",
  )[0];

  if (!duplicateFinding || !mriFinding) {
    throw new Error("Expected knee sample findings are missing");
  }

  it("writes a clean JSON receipt with timestamp, disclaimer, and exact totals", () => {
    const json = buildAuditReceiptJson(
      report,
      new Set([duplicateFinding.id, mriFinding.id]),
    );

    expect(json).toContain("\n  ");
    const parsed = JSON.parse(json) as {
      receiptVersion: string;
      generatedAt: string;
      disclaimer: string;
      calculationNote: string;
      bill: { title: string; facilityName: string; itemCount: number };
      totals: {
        totalBilledCents: number;
        totalFairTargetCents: number;
        totalFlaggedOverchargeCents: number;
        selectedFindingCount: number;
      };
      selectedFindingIds: string[];
      selectedFindings: Array<{
        id: string;
        cptCode: string;
        type: string;
        estimatedOverchargeCents: number;
      }>;
    };

    expect(parsed.receiptVersion).toBe("1.0");
    expect(Number.isNaN(Date.parse(parsed.generatedAt))).toBe(false);
    expect(new Date(parsed.generatedAt).toISOString()).toBe(parsed.generatedAt);
    expect(parsed.disclaimer.toLowerCase()).toContain("illustrative");
    expect(parsed.disclaimer).toContain("CMS");
    expect(parsed.calculationNote).toContain("single highest reduction");

    expect(parsed.bill).toEqual({
      title: "Outpatient Knee MRI & Ortho Follow-up",
      facilityName: "Cedar Ridge Orthopedic Hospital",
      itemCount: 9,
    });
    expect(parsed.totals).toEqual({
      totalBilledCents: 462000,
      totalFairTargetCents: 272044,
      totalFlaggedOverchargeCents: 189956,
      selectedFindingCount: 2,
    });
    expect(parsed.selectedFindingIds).toEqual([
      duplicateFinding.id,
      mriFinding.id,
    ]);
    expect(parsed.selectedFindings).toHaveLength(2);
    expect(parsed.selectedFindings.map((finding) => finding.cptCode)).toEqual([
      "G0463",
      "73721",
    ]);
    expect(parsed.selectedFindings.map((finding) => finding.type)).toEqual([
      "duplicate",
      "markup",
    ]);
  });

  it("updates totals and selected findings when the selection changes", () => {
    const parsed = JSON.parse(
      buildAuditReceiptJson(report, new Set([mriFinding.id])),
    ) as {
      totals: {
        totalFairTargetCents: number;
        totalFlaggedOverchargeCents: number;
        selectedFindingCount: number;
      };
      selectedFindings: Array<{ cptCode: string }>;
    };

    expect(parsed.totals).toEqual({
      totalBilledCents: 462000,
      totalFairTargetCents: 324044,
      totalFlaggedOverchargeCents: 137956,
      selectedFindingCount: 1,
    });
    expect(parsed.selectedFindings.map((finding) => finding.cptCode)).toEqual([
      "73721",
    ]);
  });

  it("records overlapping selected findings while keeping totals capped per line", () => {
    const erReport = auditSample("er-chest-pain");
    const edMarkup = findingsForLine(erReport, "er-99285-ed-visit", "markup")[0];
    const edUpcoding = findingsForLine(
      erReport,
      "er-99285-ed-visit",
      "upcoding",
    )[0];

    if (!edMarkup || !edUpcoding) {
      throw new Error("Expected ER findings are missing");
    }

    const parsed = JSON.parse(
      buildAuditReceiptJson(erReport, new Set([edMarkup.id, edUpcoding.id])),
    ) as {
      totals: {
        totalBilledCents: number;
        totalFairTargetCents: number;
        totalFlaggedOverchargeCents: number;
        selectedFindingCount: number;
      };
    };

    expect(parsed.totals).toEqual({
      totalBilledCents: 948000,
      totalFairTargetCents: 796770,
      totalFlaggedOverchargeCents: 151230,
      selectedFindingCount: 2,
    });
  });
});
