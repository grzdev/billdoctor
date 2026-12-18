import {
  NCCI_BUNDLING_PAIRS,
  getCptBenchmark,
  type BenchmarkRateSetting,
} from "../data/cptBenchmarks";
import type {
  AuditFinding,
  BillAuditReport,
  BillLineItem,
  ImportExclusion,
  TotalBasis,
} from "../types/bill";

export interface AuditBillInput {
  billTitle: string;
  facilityName: string;
  isEmergency?: boolean;
  facilityInNetwork?: boolean;
  items: BillLineItem[];
  importWarnings?: string[];
  importExclusions?: ImportExclusion[];
  totalBasis?: TotalBasis;
}

export interface SelectedAuditTotals {
  totalBilledCents: number;
  totalFairTargetCents: number;
  totalFlaggedOverchargeCents: number;
}

/**
 * Modifiers that support a genuinely separate, distinct service on the same
 * date. A repeat line carrying one of these is not automatically a duplicate.
 * Modifier 91 is included for repeat clinical diagnostic laboratory tests.
 */
const DISTINCT_SERVICE_MODIFIERS = new Set([
  "59",
  "76",
  "77",
  "91",
  "XE",
  "XS",
  "XP",
  "XU",
]);

/** Modifiers that can override an NCCI bundle when the distinct service is documented. */
const NCCI_OVERRIDE_MODIFIERS = new Set(["59", "XE"]);

const DUPLICATE_CITATION =
  "CMS Medicare NCCI Policy Manual, Ch. I (General Correct Coding Policies) and NCCI Procedure-to-Procedure (PTP) edit files — duplicate services; a distinct-service or repeat-test modifier (59, 76, 77, 91, XE, XS, XP, or XU) is required to report a separate same-day service or repeat clinical lab test.";

const NSA_CITATION =
  "Federal No Surprises Act, 45 CFR §§ 149.110 and 149.410 (emergency services cost-sharing and balance-billing protections) and § 149.420 (non-emergency ancillary services at participating facilities); Public Health Service Act § 2799A-1.";

const UPCODING_CITATION =
  "CMS Medicare Physician Fee Schedule, CY 2025 national reference benchmarks (conversion factor $32.3465) for 99285 and 99284; CMS/AMA evaluation and management documentation guidelines (medical decision making or time).";

const RATE_SETTING_LABELS: Record<BenchmarkRateSetting, string> = {
  "pfs-facility": "PFS facility national benchmark",
  "pfs-nonfacility": "PFS non-facility/global national benchmark",
  opps: "OPPS national unadjusted rate",
  clfs: "Clinical Laboratory Fee Schedule national limit",
  anesthesia: "anesthesia base/time-unit benchmark",
};

/**
 * Format integer cents as U.S. dollars, e.g. 123450 -> "$1,234.50".
 * Uses integer arithmetic only so displayed figures never drift.
 */
export function formatCents(cents: number): string {
  const rounded = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = rounded < 0 ? "-" : "";
  const absolute = Math.abs(rounded);
  const dollars = Math.floor(absolute / 100);
  const remainder = absolute % 100;
  const groupedDollars = String(dollars).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ",",
  );

  return `${sign}$${groupedDollars}.${String(remainder).padStart(2, "0")}`;
}

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function normalizeModifiers(modifiers: readonly string[]): string[] {
  return modifiers
    .map((modifier) => modifier.trim().replace(/^[-–—]+/, "").toUpperCase())
    .filter((modifier) => modifier.length > 0);
}

function hasAnyModifier(
  modifiers: readonly string[],
  allowed: ReadonlySet<string>,
): boolean {
  return normalizeModifiers(modifiers).some((modifier) => allowed.has(modifier));
}

/**
 * Round a non-negative rational number (numerator / denominator) half-up using
 * integer arithmetic only. Used for 3.5x thresholds, 35% fallbacks, etc.
 */
function roundHalfUpDiv(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0;
  }
  return Math.floor((numerator + Math.floor(denominator / 2)) / denominator);
}

function sumBilledCents(items: readonly BillLineItem[]): number {
  return items.reduce((total, item) => total + item.billedCents, 0);
}

// ── Rule 1: duplicate charges ────────────────────────────────────────────

function findDuplicateFindings(items: readonly BillLineItem[]): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const firstSeen = new Set<string>();

  for (const item of items) {
    const code = normalizeCode(item.cptCode);
    const date = item.serviceDate.trim();

    // Undated charges cannot be confirmed as same-day duplicates.
    if (date.length === 0) {
      continue;
    }

    const key = `${code}|${date}`;

    if (!firstSeen.has(key)) {
      firstSeen.add(key);
      continue;
    }

    // The repeat line is allowed only when it carries a distinct-service modifier.
    if (hasAnyModifier(item.modifiers, DISTINCT_SERVICE_MODIFIERS)) {
      continue;
    }

    findings.push({
      id: `${item.id}:duplicate`,
      lineItemId: item.id,
      type: "duplicate",
      severity: "high",
      title: `Duplicate charge — CPT ${code} billed again on ${date || "the same date"}`,
      explanation: `CPT ${code} appears more than once on ${date || "the same date of service"} without a distinct-service or repeat-test modifier (59, 76, 77, 91, XE, XS, XP, or XU). The repeat charge of ${formatCents(item.billedCents)} should be removed unless the provider can document a separate, distinct service or repeat lab test.`,
      citation: DUPLICATE_CITATION,
      medicareRefCents: null,
      fairTargetCents: 0,
      estimatedOverchargeCents: item.billedCents,
    });
  }

  return findings;
}

// ── Rule 2: NCCI unbundling ──────────────────────────────────────────────

function findUnbundlingFindings(items: readonly BillLineItem[]): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const codesByDate = new Map<string, Set<string>>();

  for (const item of items) {
    const date = item.serviceDate.trim();
    // Undated charges cannot be confirmed as same-day bundled procedures.
    if (date.length === 0) {
      continue;
    }
    const codes = codesByDate.get(date) ?? new Set<string>();
    codes.add(normalizeCode(item.cptCode));
    codesByDate.set(date, codes);
  }

  for (const item of items) {
    const code = normalizeCode(item.cptCode);
    const date = item.serviceDate.trim();
    if (date.length === 0) {
      continue;
    }
    const sameDayCodes = codesByDate.get(date);

    if (!sameDayCodes) {
      continue;
    }

    const matchingPairs = NCCI_BUNDLING_PAIRS.filter(
      (pair) =>
        pair.componentCode === code && sameDayCodes.has(pair.parentCode),
    );

    if (matchingPairs.length === 0) {
      continue;
    }

    // A documented distinct service (59/XE) can override the edit.
    if (hasAnyModifier(item.modifiers, NCCI_OVERRIDE_MODIFIERS)) {
      continue;
    }

    const primaryPair = matchingPairs[0];
    if (!primaryPair) {
      continue;
    }

    const parentCodes = matchingPairs.map((pair) => pair.parentCode);
    const additionalPairs = matchingPairs
      .slice(1)
      .map((pair) => `${pair.parentCode}/${pair.componentCode}`);
    const benchmark = getCptBenchmark(code);

    findings.push({
      id: `${item.id}:unbundling`,
      lineItemId: item.id,
      type: "unbundling",
      severity: "high",
      title: `NCCI unbundling — CPT ${code} is bundled into ${parentCodes.join(", ")}`,
      explanation: `CPT ${code} is a component of ${parentCodes.length === 1 ? `CPT ${parentCodes[0]}` : `CPTs ${parentCodes.join(", ")}`} billed on ${date || "the same date"}. Under the CMS National Correct Coding Initiative, the component is not separately payable alongside that same-day service unless a documented distinct service supports modifier 59 or XE. The separate ${formatCents(item.billedCents)} charge should be removed.`,
      citation:
        additionalPairs.length > 0
          ? `${primaryPair.citation} Additional same-day NCCI PTP pairs: ${additionalPairs.join(", ")}.`
          : primaryPair.citation,
      medicareRefCents: benchmark
        ? benchmark.medicareRefCents * item.quantity
        : null,
      fairTargetCents: 0,
      estimatedOverchargeCents: item.billedCents,
    });
  }

  return findings;
}

// ── Rule 3: No Surprises Act ─────────────────────────────────────────────

function findNsaFindings(
  input: AuditBillInput,
  items: readonly BillLineItem[],
): AuditFinding[] {
  const findings: AuditFinding[] = [];

  for (const item of items) {
    if (item.inNetwork !== false) {
      continue;
    }

    const protectedByNsa =
      input.isEmergency === true ||
      item.isEmergency === true ||
      (input.facilityInNetwork === true && item.providerType === "ancillary");

    if (!protectedByNsa) {
      continue;
    }

    const code = normalizeCode(item.cptCode);
    const benchmark = getCptBenchmark(code);
    const medicareTotal = benchmark
      ? benchmark.medicareRefCents * item.quantity
      : null;

    const fairTargetCents =
      medicareTotal !== null
        ? Math.min(item.billedCents, medicareTotal * 2)
        : Math.min(
            item.billedCents,
            roundHalfUpDiv(item.billedCents * 35, 100),
          );

    const estimatedOverchargeCents = Math.max(
      0,
      item.billedCents - fairTargetCents,
    );

    const reasons: string[] = [];
    if (input.isEmergency === true) {
      reasons.push("the visit is an emergency");
    }
    if (item.isEmergency === true) {
      reasons.push("the service is emergency care");
    }
    if (
      input.facilityInNetwork === true &&
      item.providerType === "ancillary"
    ) {
      reasons.push(
        "the out-of-network ancillary service was furnished at an in-network facility",
      );
    }

    const fairTargetBasis =
      medicareTotal !== null
        ? `The illustrative fair target is 200% of the CMS Medicare benchmark for CPT ${code} (${formatCents(medicareTotal)} × 2 = ${formatCents(medicareTotal * 2)}), capped at the amount billed.`
        : `No CMS benchmark is available for CPT ${code}; the illustrative fair target is 35% of the amount billed.`;

    findings.push({
      id: `${item.id}:nsa`,
      lineItemId: item.id,
      type: "nsa",
      severity: "high",
      title: `Potential billing protection — out-of-network ${item.providerType ?? "provider"} charge`,
      explanation: `This out-of-network charge may be subject to federal No Surprises Act protections because ${reasons.join(" and ")}. If the No Surprises Act applies, cost sharing is generally limited to in-network levels and balance billing above that amount may be prohibited. Eligibility and coverage should be verified with the provider and health plan. ${fairTargetBasis}`,
      citation: NSA_CITATION,
      medicareRefCents: medicareTotal,
      fairTargetCents,
      estimatedOverchargeCents,
    });
  }

  return findings;
}

// ── Rule 4: extreme chargemaster markup ──────────────────────────────────

function findMarkupFindings(items: readonly BillLineItem[]): AuditFinding[] {
  const findings: AuditFinding[] = [];

  for (const item of items) {
    const benchmark = getCptBenchmark(item.cptCode);
    if (!benchmark || item.quantity <= 0) {
      continue;
    }

    const code = normalizeCode(item.cptCode);
    const medicareTotal = benchmark.medicareRefCents * item.quantity;
    if (medicareTotal <= 0) {
      continue;
    }

    // Strictly greater than 3.5x Medicare: threshold = round(medicareTotal * 7 / 2).
    const markupThreshold = roundHalfUpDiv(medicareTotal * 7, 2);
    if (item.billedCents <= markupThreshold) {
      continue;
    }

    const multipleTenths = roundHalfUpDiv(item.billedCents * 10, medicareTotal);
    const multipleLabel = `${Math.floor(multipleTenths / 10)}.${multipleTenths % 10}x CMS Medicare`;
    const fairTargetCents = Math.min(item.billedCents, medicareTotal * 2);
    const estimatedOverchargeCents = Math.max(
      0,
      item.billedCents - fairTargetCents,
    );
    const severity = item.billedCents >= medicareTotal * 5 ? "high" : "medium";

    findings.push({
      id: `${item.id}:markup`,
      lineItemId: item.id,
      type: "markup",
      severity,
      title: `Extreme chargemaster markup — ${multipleLabel}`,
      explanation: `CPT ${code} was billed at ${formatCents(item.billedCents)}${item.quantity !== 1 ? ` for ${item.quantity} units` : ""}, which is ${multipleLabel}. The illustrative CMS Medicare benchmark for this line is ${formatCents(medicareTotal)}. The fair target is 200% of Medicare (${formatCents(medicareTotal * 2)}), capped at the amount billed.`,
      citation: `Illustrative CY 2025 CMS Medicare reference benchmark for CPT ${code} (${RATE_SETTING_LABELS[benchmark.rateSetting]}); fair target = 200% of Medicare. RAND Hospital Price Transparency Study Round 5.0 (2024) reports commercial hospital prices averaging ~254% of Medicare and chargemaster sticker prices frequently exceeding 400%–1,000% of Medicare.`,
      medicareRefCents: medicareTotal,
      fairTargetCents,
      estimatedOverchargeCents,
    });
  }

  return findings;
}

// ── Rule 5: Level 5 ER upcoding review ───────────────────────────────────

function findUpcodingFindings(items: readonly BillLineItem[]): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const level5Benchmark = getCptBenchmark("99285");
  const level4Benchmark = getCptBenchmark("99284");

  for (const item of items) {
    if (normalizeCode(item.cptCode) !== "99285" || item.billedCents <= 0) {
      continue;
    }

    const quantity = item.quantity > 0 ? item.quantity : 1;
    const level5Total = level5Benchmark
      ? level5Benchmark.medicareRefCents * quantity
      : 0;
    const level4Total = level4Benchmark
      ? level4Benchmark.medicareRefCents * quantity
      : 0;

    // The incremental Level 5-vs-Level 4 premium, scaled by quantity and
    // conservatively capped at the amount billed above the Level 4 benchmark.
    const levelDelta = Math.max(0, level5Total - level4Total);
    const amountAboveLevel4 = Math.max(0, item.billedCents - level4Total);
    const estimatedOverchargeCents =
      level4Benchmark && levelDelta > 0
        ? Math.min(levelDelta, amountAboveLevel4)
        : 0;

    // This finding isolates only the upcoding premium; the separate markup
    // finding (when applicable) addresses the remainder of the charge.
    const fairTargetCents = item.billedCents - estimatedOverchargeCents;

    const explanation =
      estimatedOverchargeCents > 0
        ? `A Level 5 emergency visit (99285) was billed at ${formatCents(item.billedCents)}. Request the itemized UB-04 and the physician documentation (medical decision making, nature of the presenting problem, and time) that justifies Level 5 rather than Level 4 (99284). The illustrative Medicare difference is ${formatCents(levelDelta)} (99285 ${formatCents(level5Total)} vs 99284 ${formatCents(level4Total)}); this finding conservatively estimates only that incremental upcoding premium and leaves the separate chargemaster markup to the markup rule.`
        : `A Level 5 emergency visit (99285) was billed at ${formatCents(item.billedCents)}, which is already at or below the illustrative Level 4 benchmark of ${formatCents(level4Total)}. No upcoding premium is estimated, but request the itemized UB-04 and physician documentation justifying Level 5 rather than Level 4 (99284).`;

    findings.push({
      id: `${item.id}:upcoding`,
      lineItemId: item.id,
      type: "upcoding",
      severity: "medium",
      title: "Level 5 ER visit — request documentation for 99285 vs 99284",
      explanation,
      citation: UPCODING_CITATION,
      medicareRefCents: level5Benchmark ? level5Total : null,
      fairTargetCents,
      estimatedOverchargeCents,
    });
  }

  return findings;
}

// ── Report totals with per-line anti-double-counting ─────────────────────

/**
 * Recalculate exact totals for any subset of findings.
 *
 * Anti-double-counting rule: for each line item, take the single highest
 * reduction among the selected findings on that line (never the sum), capped
 * at the line's billed amount. The fair target is the billed total minus the
 * selected reductions, so totals always satisfy:
 *   0 <= totalFlaggedOverchargeCents <= totalBilledCents
 *   totalFairTargetCents = totalBilledCents - totalFlaggedOverchargeCents
 */
export function computeSelectedTotals(
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
): SelectedAuditTotals {
  const billedByLine = new Map<string, number>();
  for (const item of report.items) {
    billedByLine.set(
      item.id,
      (billedByLine.get(item.id) ?? 0) + item.billedCents,
    );
  }

  const strongestReductionByLine = new Map<string, number>();

  for (const finding of report.findings) {
    if (!selectedFindingIds.has(finding.id)) {
      continue;
    }

    const billedCents = billedByLine.get(finding.lineItemId);
    if (billedCents === undefined) {
      continue;
    }

    const reduction = Math.min(
      billedCents,
      Math.max(0, finding.estimatedOverchargeCents),
    );
    const currentStrongest = strongestReductionByLine.get(finding.lineItemId) ?? 0;

    if (reduction > currentStrongest) {
      strongestReductionByLine.set(finding.lineItemId, reduction);
    }
  }

  const totalBilledCents = sumBilledCents(report.items);
  const totalFlaggedOverchargeCents = Array.from(
    strongestReductionByLine.values(),
  ).reduce((total, reduction) => total + reduction, 0);

  return {
    totalBilledCents,
    totalFairTargetCents: totalBilledCents - totalFlaggedOverchargeCents,
    totalFlaggedOverchargeCents,
  };
}

/**
 * Deterministically audit a hospital bill with the five BillDoctor rules.
 * Every monetary computation is integer cents; findings are emitted in a
 * stable rule order (duplicate → unbundling → NSA → markup → upcoding).
 */
export function auditBill(input: AuditBillInput): BillAuditReport {
  const items = input.items;
  const findings: AuditFinding[] = [
    ...findDuplicateFindings(items),
    ...findUnbundlingFindings(items),
    ...findNsaFindings(input, items),
    ...findMarkupFindings(items),
    ...findUpcodingFindings(items),
  ];

  const report: BillAuditReport = {
    billTitle: input.billTitle,
    facilityName: input.facilityName,
    items,
    findings,
    totalBilledCents: sumBilledCents(items),
    totalFairTargetCents: 0,
    totalFlaggedOverchargeCents: 0,
    importWarnings: input.importWarnings ? [...input.importWarnings] : [],
    importExclusions: input.importExclusions ? [...input.importExclusions] : [],
    totalBasis: input.totalBasis ?? "complete-statement",
  };

  const totals = computeSelectedTotals(
    report,
    new Set(findings.map((finding) => finding.id)),
  );

  report.totalFairTargetCents = totals.totalFairTargetCents;
  report.totalFlaggedOverchargeCents = totals.totalFlaggedOverchargeCents;

  return report;
}
