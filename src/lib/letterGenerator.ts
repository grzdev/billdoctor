import { BENCHMARK_DISCLAIMER } from "../data/cptBenchmarks";
import type {
  AuditFinding,
  AuditFlagType,
  BillAuditReport,
  BillLineItem,
} from "../types/bill";
import { computeSelectedTotals, formatCents } from "./auditEngine";

export interface DisputeLetterMeta {
  patientName: string;
  accountNumber: string;
  visitDate: string;
}

export interface PhoneScript {
  opening: string;
  talkingPoints: string[];
  rebuttals: Array<{ objection: string; response: string }>;
  closing: string;
}

interface DisputedLine {
  item: BillLineItem;
  findings: AuditFinding[];
  reductionCents: number;
  fairTargetCents: number;
}

const FINDING_TYPE_LABELS: Record<AuditFlagType, string> = {
  duplicate: "Duplicate charge",
  unbundling: "NCCI unbundling",
  nsa: "Potential billing protection",
  markup: "Extreme chargemaster markup",
  upcoding: "Level-of-service upcoding review",
};

const FINDING_TYPE_ORDER: readonly AuditFlagType[] = [
  "duplicate",
  "unbundling",
  "nsa",
  "markup",
  "upcoding",
];

function normalizeModifier(modifier: string): string {
  return modifier.trim().replace(/^[-–—]+/, "").toUpperCase();
}

function formatCptWithModifiers(item: BillLineItem): string {
  const modifiers = item.modifiers
    .map(normalizeModifier)
    .filter((modifier) => modifier.length > 0);
  return modifiers.length > 0
    ? `${item.cptCode}-${modifiers.join("-")}`
    : item.cptCode;
}

function findingReductionCents(
  finding: AuditFinding,
  billedCents: number,
): number {
  return Math.min(billedCents, Math.max(0, finding.estimatedOverchargeCents));
}

function buildDisputedLines(
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
): DisputedLine[] {
  const selectedByLine = new Map<string, AuditFinding[]>();

  for (const finding of report.findings) {
    if (!selectedFindingIds.has(finding.id)) {
      continue;
    }
    const list = selectedByLine.get(finding.lineItemId) ?? [];
    list.push(finding);
    selectedByLine.set(finding.lineItemId, list);
  }

  const lines: DisputedLine[] = [];

  for (const item of report.items) {
    const findings = selectedByLine.get(item.id);
    if (!findings || findings.length === 0) {
      continue;
    }

    const reductionCents = Math.max(
      0,
      ...findings.map((finding) =>
        findingReductionCents(finding, item.billedCents),
      ),
    );

    lines.push({
      item,
      findings,
      reductionCents,
      fairTargetCents: item.billedCents - reductionCents,
    });
  }

  return lines;
}

function getWinningFinding(
  findings: readonly AuditFinding[],
  billedCents: number,
): AuditFinding | undefined {
  let winner: AuditFinding | undefined;
  let winnerReduction = -1;

  for (const finding of findings) {
    const reduction = findingReductionCents(finding, billedCents);
    if (reduction > winnerReduction) {
      winner = finding;
      winnerReduction = reduction;
    }
  }

  return winner;
}

function lineReference(line: DisputedLine): string {
  return `CPT ${line.item.cptCode} on ${line.item.serviceDate || "the bill"} (billed ${formatCents(line.item.billedCents)}, reduction ${formatCents(line.reductionCents)})`;
}

function currentLetterDate(): string {
  return new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * Generate a polite, firm, ready-to-mail Itemized Billing Dispute & Reduction
 * Request for the selected findings. Overlapping findings on one line are
 * presented together, with only the single largest reduction requested.
 */
export function generateDisputeLetter(
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
  meta: DisputeLetterMeta,
): string {
  const totals = computeSelectedTotals(report, selectedFindingIds);
  const disputedLines = buildDisputedLines(report, selectedFindingIds);
  const selectedFindingCount = disputedLines.reduce(
    (total, line) => total + line.findings.length,
    0,
  );

  const patientName = meta.patientName.trim() || "[Patient name]";
  const accountNumber = meta.accountNumber.trim() || "[Account number]";
  const visitDate = meta.visitDate.trim() || "[Date of service]";

  const itemBlocks = disputedLines.map((line, index) => {
    const block: string[] = [];
    const modifiers = formatCptWithModifiers(line.item);

    block.push(
      `${index + 1}. ${line.item.serviceDate || "Date not stated"} | CPT ${modifiers} | ${line.item.description}`,
    );
    block.push(
      `   Billed: ${formatCents(line.item.billedCents)} | Fair target: ${formatCents(line.fairTargetCents)} | Reduction requested: ${formatCents(line.reductionCents)}`,
    );

    if (line.findings.length > 1) {
      block.push(
        `   This line has ${line.findings.length} selected findings. Only the single largest reduction is requested; overlapping findings are not added together.`,
      );
    }

    for (const finding of line.findings) {
      block.push(
        `   - ${finding.title} [${FINDING_TYPE_LABELS[finding.type]}; ${finding.severity} severity]`,
      );
      block.push(`     ${finding.explanation}`);
      block.push(`     Citation: ${finding.citation}`);
    }

    return block.join("\n");
  });

  const disputedItemsSection =
    itemBlocks.length > 0
      ? itemBlocks.join("\n\n")
      : "No specific line items are currently selected. Please treat this letter as a request for a complete itemized UB-04 and a 30-day billing hold while I review the account.";

  const importWarnings = report.importWarnings ?? [];
  const importReviewSection =
    importWarnings.length > 0
      ? `IMPORT REVIEW NOTES\n\n${importWarnings.map((warning) => `- ${warning}`).join("\n")}\n\n`
      : "";
  const isReviewedSubtotal = report.totalBasis === "reviewed-subtotal";
  const totalBasisPhrase = isReviewedSubtotal
    ? `a reviewed subtotal of ${formatCents(totals.totalBilledCents)} (not a complete statement total)`
    : `a total billed amount of ${formatCents(totals.totalBilledCents)}`;
  const totalBasisLabel = isReviewedSubtotal
    ? "Reviewed subtotal"
    : "Total billed";

  return `${currentLetterDate()}

${patientName}
Account: ${accountNumber}
Date of service: ${visitDate}

Billing Department
${report.facilityName}

Re: Itemized Billing Dispute & Reduction Request — Account ${accountNumber}

Dear Billing Department,

I am writing to dispute the selected charges listed below on my itemized statement from ${report.facilityName}. I am requesting a reduction of ${formatCents(totals.totalFlaggedOverchargeCents)} and a corrected statement reflecting a fair target of ${formatCents(totals.totalFairTargetCents)} on ${totalBasisPhrase}.

Each item below identifies the exact CPT/HCPCS code, date of service, billed amount, fair target, reduction requested, and supporting citation.

${importReviewSection}DISPUTED ITEMS

${disputedItemsSection}

SUMMARY

${totalBasisLabel}: ${formatCents(totals.totalBilledCents)}
Total disputed reduction requested: ${formatCents(totals.totalFlaggedOverchargeCents)}
Fair target after selected reductions: ${formatCents(totals.totalFairTargetCents)}
Selected findings: ${selectedFindingCount} across ${disputedLines.length} line item${disputedLines.length === 1 ? "" : "s"}

REQUESTED ACTION (WITHIN 30 DAYS)

1. Place the disputed balance of ${formatCents(totals.totalFlaggedOverchargeCents)} on a 30-day billing hold and do not refer the account to collections while this dispute is pending.
2. Send me the complete itemized UB-04 claim form and a detailed line-item statement showing revenue codes, CPT/HCPCS codes, modifiers, units, dates of service, and charges supporting each selected item.
3. Correct the statement by removing the disputed reduction and issuing a revised balance of no more than ${formatCents(totals.totalFairTargetCents)}.
4. If you believe any selected charge is correct, send the specific documentation and billing citation that supports it, and identify the person who will review this dispute.

This is a good-faith attempt to resolve the account directly. If we cannot resolve the matter within 30 days, I will escalate it to my health plan and the appropriate state or federal dispute process. I look forward to your written response.

Sincerely,

${patientName}
Account: ${accountNumber}
`;
}

/**
 * Generate a concise ~3-minute billing-desk phone script tailored to the
 * selected findings. Per-line reductions are assigned to the single strongest
 * selected finding, so talking-point amounts always reconcile to the exact
 * disputed total.
 */
export function generatePhoneScript(
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
): PhoneScript {
  const totals = computeSelectedTotals(report, selectedFindingIds);
  const disputedLines = buildDisputedLines(report, selectedFindingIds);
  const selectedFindings = disputedLines.flatMap((line) => line.findings);
  const itemById = new Map(report.items.map((item) => [item.id, item]));

  const totalReduction = totals.totalFlaggedOverchargeCents;
  const totalBilled = totals.totalBilledCents;
  const totalFairTarget = totals.totalFairTargetCents;

  const opening =
    totalReduction > 0
      ? `Hi, this is [your name]. I'm calling about the ${report.billTitle} statement from ${report.facilityName} (account [account number]). I've reviewed the itemized charges and am requesting a ${formatCents(totalReduction)} correction. Do you have a moment to review the specific lines with me?`
      : `Hi, this is [your name]. I'm calling about the ${report.billTitle} statement from ${report.facilityName} (account [account number]). I'd like to request a complete itemized UB-04 and review the account.`;

  const winningLinesByType = new Map<AuditFlagType, DisputedLine[]>();
  const supportingFindings: AuditFinding[] = [];

  for (const line of disputedLines) {
    const winner = getWinningFinding(line.findings, line.item.billedCents);
    if (!winner) {
      continue;
    }

    const list = winningLinesByType.get(winner.type) ?? [];
    list.push(line);
    winningLinesByType.set(winner.type, list);

    for (const finding of line.findings) {
      if (finding !== winner) {
        supportingFindings.push(finding);
      }
    }
  }

  const typePoint: Record<AuditFlagType, string> = {
    duplicate:
      "These are repeat charges for the same CPT and date without a distinct-service modifier; please remove the repeats.",
    unbundling:
      "These component charges are included in a same-day parent service under NCCI; please remove the separate component charges.",
    nsa: "This out-of-network charge may be protected by the federal No Surprises Act; if it applies, my responsibility may be limited to in-network cost sharing. Please verify eligibility and coverage with my health plan.",
    markup:
      "These charges are far above the CMS Medicare reference benchmark; I'm asking for no more than 200% of Medicare.",
    upcoding:
      "I'm asking for the itemized UB-04 and physician documentation supporting Level 5 rather than Level 4.",
  };

  const isReviewedSubtotal = report.totalBasis === "reviewed-subtotal";
  const bottomLine = isReviewedSubtotal
    ? `Bottom line: The reviewed charges total ${formatCents(totalBilled)} (a subtotal, not a complete statement total). I'm disputing ${formatCents(totalReduction)} and asking for a corrected negotiation target of ${formatCents(totalFairTarget)}. I have the line-item detail and citations in front of me.`
    : `Bottom line: The statement bills ${formatCents(totalBilled)}. I'm disputing ${formatCents(totalReduction)} and asking for a corrected negotiation target of ${formatCents(totalFairTarget)}. I have the line-item detail and citations in front of me.`;

  const talkingPoints: string[] = [bottomLine];

  for (const type of FINDING_TYPE_ORDER) {
    const lines = winningLinesByType.get(type);
    if (!lines || lines.length === 0) {
      continue;
    }

    const typeReduction = lines.reduce(
      (total, line) => total + line.reductionCents,
      0,
    );
    const shown = lines.slice(0, 3).map(lineReference);
    const more =
      lines.length > 3
        ? `, plus ${lines.length - 3} more line${lines.length - 3 === 1 ? "" : "s"}`
        : "";

    talkingPoints.push(
      `${FINDING_TYPE_LABELS[type]} — ${formatCents(typeReduction)}: ${shown.join("; ")}${more}. ${typePoint[type]}`,
    );
  }

  if (supportingFindings.length > 0) {
    const shown = supportingFindings.slice(0, 3).map((finding) => {
      const item = itemById.get(finding.lineItemId);
      return item
        ? `CPT ${item.cptCode} on ${item.serviceDate || "the bill"} (${FINDING_TYPE_LABELS[finding.type]})`
        : FINDING_TYPE_LABELS[finding.type];
    });
    const more =
      supportingFindings.length > 3
        ? `, plus ${supportingFindings.length - 3} more`
        : "";

    talkingPoints.push(
      `Also selected, but not added twice: ${shown.join("; ")}${more}. These overlap with a stronger remedy on the same line, so I'm asking for the single highest correction per line, not a sum.`,
    );
  }

  const importWarnings = report.importWarnings ?? [];
  if (importWarnings.length > 0) {
    talkingPoints.push(
      `Import review notes: ${importWarnings.join(" ")}`,
    );
  }

  talkingPoints.push(
    `Please put the ${formatCents(totalReduction)} disputed amount on a 30-day billing hold and send the complete itemized UB-04 with revenue codes, CPT/HCPCS codes, modifiers, units, and dates of service.`,
  );

  const selectedTypes = new Set(selectedFindings.map((finding) => finding.type));
  const firstOfType = (type: AuditFlagType): AuditFinding | undefined =>
    selectedFindings.find((finding) => finding.type === type);

  const rebuttals: Array<{ objection: string; response: string }> = [];

  const duplicateFinding = firstOfType("duplicate");
  if (duplicateFinding) {
    const item = itemById.get(duplicateFinding.lineItemId);
    rebuttals.push({
      objection: "The second line is a separate service — our system shows two charges.",
      response: `Please identify the distinct second service and the modifier (59, 76, 77, XE, XS, XP, or XU) for CPT ${item?.cptCode ?? "the repeated code"} on ${item?.serviceDate || "the same date"}. Without that, I'm asking you to remove the repeat charge.`,
    });
  }

  const unbundlingFinding = firstOfType("unbundling");
  if (unbundlingFinding) {
    const item = itemById.get(unbundlingFinding.lineItemId);
    const parentText =
      unbundlingFinding.title.split("bundled into ")[1] ??
      "the same-day parent service";
    rebuttals.push({
      objection: "Those are separate tests or services, so each one is billed separately.",
      response: `Under NCCI, CPT ${item?.cptCode ?? "the component code"} is a component of ${parentText} on the same date. Unless you can document a distinct service with modifier 59 or XE, the separate component charge is not payable.`,
    });
  }

  const nsaFinding = firstOfType("nsa");
  if (nsaFinding) {
    const item = itemById.get(nsaFinding.lineItemId);
    rebuttals.push({
      objection: "The provider is out-of-network, so you owe the balance.",
      response: `I believe the out-of-network charge for CPT ${item?.cptCode ?? "the service"} on ${item?.serviceDate || "this visit"} may be protected by the federal No Surprises Act (45 CFR § 149). If it applies, my cost sharing is limited to in-network levels. Please verify eligibility and coverage with my health plan, remove the balance from my account, and route it to my plan.`,
    });
  }

  const markupFinding = firstOfType("markup");
  if (markupFinding) {
    const item = itemById.get(markupFinding.lineItemId);
    const multipleLabel =
      markupFinding.title.split("— ")[1] ?? "well above the Medicare benchmark";
    rebuttals.push({
      objection: "Those are our standard chargemaster rates.",
      response: `A list price is not a fair allowed amount. CPT ${item?.cptCode ?? "the service"} is ${multipleLabel}; I'm asking for no more than 200% of the CMS Medicare benchmark, which is ${formatCents(markupFinding.fairTargetCents)} for that line.`,
    });
  }

  const upcodingFinding = firstOfType("upcoding");
  if (upcodingFinding) {
    const item = itemById.get(upcodingFinding.lineItemId);
    rebuttals.push({
      objection: "The physician documented a Level 5 visit.",
      response: `Please send the itemized UB-04 and the physician note for CPT ${item?.cptCode ?? "99285"} on ${item?.serviceDate || "the visit"} showing the medical decision making or time that supports Level 5 instead of Level 4 (99284). If the note does not support Level 5, please correct the code and adjust the charge.`,
    });
  }

  // Always-available general responses, tailored with the exact disputed total.
  if (!selectedTypes.has("markup")) {
    rebuttals.push({
      objection: "That is just how our billing system prices the service.",
      response:
        "I understand that is the list price, but I'm asking for a fair allowed amount supported by the itemized record and the CMS reference, not an unadjusted list charge. Please tell me what documentation supports the amount and who can adjust it.",
    });
  }

  rebuttals.push({
    objection: "We can't place a hold or change the bill over the phone.",
    response: `I'm not asking you to change it verbally. Please confirm in writing that the ${formatCents(totalReduction)} disputed amount is on a 30-day billing hold, send the UB-04 and a corrected statement, and tell me the name and extension of the person reviewing it.`,
  });

  const closing = `Thank you. Before we hang up, please confirm your name and direct extension, the reference number for this call, that the ${formatCents(totalReduction)} disputed amount is on a 30-day billing hold, and where you will send the itemized UB-04 and corrected statement. I will follow up in writing today.`;

  return { opening, talkingPoints, rebuttals, closing };
}

/**
 * Build a clean, formatted JSON audit receipt for the currently selected
 * findings, including an ISO timestamp, benchmark disclaimer, exact totals,
 * and selected-finding detail.
 */
export function buildAuditReceiptJson(
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
): string {
  const totals = computeSelectedTotals(report, selectedFindingIds);
  const itemById = new Map(report.items.map((item) => [item.id, item]));

  const selectedFindings = report.findings
    .filter((finding) => selectedFindingIds.has(finding.id))
    .map((finding) => {
      const item = itemById.get(finding.lineItemId);
      return {
        id: finding.id,
        lineItemId: finding.lineItemId,
        cptCode: item?.cptCode ?? null,
        serviceDate: item?.serviceDate ?? null,
        description: item?.description ?? null,
        billedCents: item?.billedCents ?? null,
        type: finding.type,
        severity: finding.severity,
        title: finding.title,
        explanation: finding.explanation,
        citation: finding.citation,
        medicareRefCents: finding.medicareRefCents,
        fairTargetCents: finding.fairTargetCents,
        estimatedOverchargeCents: finding.estimatedOverchargeCents,
      };
    });

  const receipt = {
    receiptVersion: "1.0",
    generatedAt: new Date().toISOString(),
    disclaimer: BENCHMARK_DISCLAIMER,
    calculationNote:
      "Selected totals apply the single highest reduction per line item; overlapping findings on the same line are not added together.",
    totalBasis: report.totalBasis ?? "complete-statement",
    totalBasisLabel:
      report.totalBasis === "reviewed-subtotal"
        ? "Reviewed subtotal (not a complete statement total)"
        : "Complete statement total",
    importWarnings: report.importWarnings ?? [],
    importExclusions: report.importExclusions ?? [],
    bill: {
      title: report.billTitle,
      facilityName: report.facilityName,
      itemCount: report.items.length,
    },
    totals: {
      totalBilledCents: totals.totalBilledCents,
      totalFairTargetCents: totals.totalFairTargetCents,
      totalFlaggedOverchargeCents: totals.totalFlaggedOverchargeCents,
      selectedFindingCount: selectedFindings.length,
    },
    selectedFindingIds: selectedFindings.map((finding) => finding.id),
    selectedFindings,
  };

  return JSON.stringify(receipt, null, 2);
}
