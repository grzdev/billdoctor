import type {
  AuditFinding,
  AuditFlagType,
  BillAuditReport,
  BillLineItem,
} from "../types/bill";
import { computeSelectedTotals, formatCents } from "./auditEngine";

export interface DemoRehearsalTurn {
  id: string;
  findingId: string | null;
  cptCode: string | null;
  serviceDate: string | null;
  type: AuditFlagType | "general";
  reply: string;
  coachingTip: string;
}

const TYPE_PREFERENCE: readonly AuditFlagType[] = [
  "duplicate",
  "unbundling",
  "nsa",
  "upcoding",
  "markup",
];

interface FindingWithItem {
  finding: AuditFinding;
  item: BillLineItem;
}

function buildReplyAndTip(
  finding: AuditFinding,
  item: BillLineItem,
): { reply: string; coachingTip: string } {
  const date = item.serviceDate || "the bill";
  const code = item.cptCode;
  const billed = formatCents(item.billedCents);

  switch (finding.type) {
    case "duplicate":
      return {
        reply: `I see more than one ${code} charge on ${date}. Our system shows both were processed — which one are you disputing?`,
        coachingTip: `Point to the exact ${code} lines on ${date} with no distinct-service or repeat-test modifier (59, 76, 77, 91, XE, XS, XP, XU). Ask for the separate report or removal of the repeat ${billed} charge.`,
      };
    case "unbundling":
      return {
        reply: `The ${code} charge is a separate service from the other same-day codes. Why shouldn't both be billed?`,
        coachingTip: `Cite the NCCI PTP edit in the finding: ${code} is a component of the same-day parent service. Ask for documentation of a distinct service with modifier 59 or XE, or removal of the separate ${billed} charge.`,
      };
    case "nsa":
      return {
        reply: `The ${code} provider is out-of-network, so the ${billed} balance is your responsibility.`,
        coachingTip: `Explain that this may be emergency care at an in-network hospital (or an out-of-network ancillary service at an in-network facility). Under 45 CFR §§ 149.110/149.410/149.420 and PHS Act § 2799A-1, if the No Surprises Act applies, cost sharing is generally limited to in-network levels — ask them to verify eligibility and coverage with your insurer, bill your health plan, and remove the balance.`,
      };
    case "upcoding":
      return {
        reply: `The physician documented a Level 5 visit, so ${code} is correct. Why do you think it should be lower?`,
        coachingTip: `Ask for the itemized UB-04 and the physician note showing the medical decision making or time that supports 99285 over 99284. If the note supports Level 4, ask for a corrected code; the conservative upcoding premium is ${formatCents(finding.estimatedOverchargeCents)}.`,
      };
    case "markup":
      return {
        reply: `The ${billed} charge for ${code} is our standard chargemaster rate. That is simply what the service costs.`,
        coachingTip: `Separate list price from a fair allowed amount. The finding sets a ${formatCents(finding.fairTargetCents)} target for ${code} (200% of the illustrative Medicare benchmark). RAND Round 5.0 found commercial prices averaging ~254% of Medicare while chargemaster stickers often exceed 400%–1,000% of Medicare. Ask for the 200% target or a supervisor.`,
      };
  }
}

/**
 * Build a realistic deterministic "Demo Rehearsal Mode" script when no
 * Fireworks API key is connected. The first three turns are tied to the
 * caller's actual selected flagged CPT codes; general hold/documentation
 * objections fill any remaining slots.
 */
export function buildDemoRehearsalTurns(
  report: BillAuditReport,
  selectedFindingIds: Set<string>,
): DemoRehearsalTurn[] {
  const itemById = new Map(report.items.map((item) => [item.id, item]));
  const candidates: FindingWithItem[] = [];

  for (const finding of report.findings) {
    if (!selectedFindingIds.has(finding.id)) {
      continue;
    }
    const item = itemById.get(finding.lineItemId);
    if (item) {
      candidates.push({ finding, item });
    }
  }

  const chosen: FindingWithItem[] = [];
  const chosenIds = new Set<string>();

  for (const type of TYPE_PREFERENCE) {
    if (chosen.length >= 3) {
      break;
    }
    const bestForType = candidates
      .filter((entry) => entry.finding.type === type)
      .sort(
        (a, b) =>
          b.finding.estimatedOverchargeCents - a.finding.estimatedOverchargeCents,
      )[0];
    if (bestForType && !chosenIds.has(bestForType.finding.id)) {
      chosen.push(bestForType);
      chosenIds.add(bestForType.finding.id);
    }
  }

  if (chosen.length < 3) {
    const remaining = candidates
      .filter((entry) => !chosenIds.has(entry.finding.id))
      .sort(
        (a, b) =>
          b.finding.estimatedOverchargeCents - a.finding.estimatedOverchargeCents,
      );
    for (const entry of remaining) {
      if (chosen.length >= 3) {
        break;
      }
      chosen.push(entry);
      chosenIds.add(entry.finding.id);
    }
  }

  const turns: DemoRehearsalTurn[] = chosen.map(({ finding, item }) => {
    const { reply, coachingTip } = buildReplyAndTip(finding, item);
    return {
      id: `demo-${finding.id}`,
      findingId: finding.id,
      cptCode: item.cptCode,
      serviceDate: item.serviceDate || null,
      type: finding.type,
      reply,
      coachingTip,
    };
  });

  const totals = computeSelectedTotals(report, selectedFindingIds);
  const generalTurns: DemoRehearsalTurn[] = [
    {
      id: "demo-general-identify",
      findingId: null,
      cptCode: null,
      serviceDate: null,
      type: "general",
      reply:
        "I'm looking at the account. Which specific charges are you disputing?",
      coachingTip: `Name the CPT code, date, billed amount, and your requested reduction (${formatCents(totals.totalFlaggedOverchargeCents)}) so the rep can find the lines quickly.`,
    },
    {
      id: "demo-general-hold",
      findingId: null,
      cptCode: null,
      serviceDate: null,
      type: "general",
      reply: "We usually don't place holds or change balances over the phone.",
      coachingTip:
        "Ask for a 30-day billing hold, written confirmation of the dispute, a reference number, and a complete itemized UB-04 with revenue codes.",
    },
    {
      id: "demo-general-supervisor",
      findingId: null,
      cptCode: null,
      serviceDate: null,
      type: "general",
      reply: "I'll need to review this with a supervisor before anything changes.",
      coachingTip:
        "Get the representative's name and extension, ask when the supervisor will respond in writing, and confirm the account is noted as disputed.",
    },
  ];

  for (const general of generalTurns) {
    if (turns.length >= 3) {
      break;
    }
    turns.push(general);
  }

  return turns.slice(0, 3);
}
