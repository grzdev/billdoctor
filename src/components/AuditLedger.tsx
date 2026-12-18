import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  BadgeDollarSign,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  ExternalLink,
  Flag,
  Info,
  ListChecks,
  Pencil,
  Plus,
  ReceiptText,
  Scale,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Modal } from "./Modal";
import {
  BENCHMARK_DISCLAIMER,
  BENCHMARK_SOURCES,
  getCptBenchmark,
  type BenchmarkRateSetting,
} from "../data/cptBenchmarks";
import { computeSelectedTotals, formatCents } from "../lib/auditEngine";
import {
  shortModelName,
  type ScanTelemetry,
} from "../lib/fireworksClient";
import type {
  AuditFinding,
  AuditFlagType,
  BillAuditReport,
  BillLineItem,
} from "../types/bill";

interface AuditLedgerProps {
  report: BillAuditReport;
  selectedFindingIds: Set<string>;
  onToggleFinding: (findingId: string) => void;
  onSetFindingsSelected: (findingIds: string[], selected: boolean) => void;
  onSelectAllFindings: () => void;
  onSelectPricingOnly: () => void;
  onSelectBillingChecks: () => void;
  onClearAllFindings: () => void;
  onAddItem: (item: BillLineItem) => void;
  onUpdateItem: (item: BillLineItem) => void;
  onRemoveItem: (itemId: string) => void;
  scanTelemetry?: ScanTelemetry | null;
  sourceNote?: string | null;
}

type ProviderTypeValue = "" | "facility" | "physician" | "ancillary";
type NetworkStatusValue = "unknown" | "in" | "out";

type LedgerFilter = "all" | "flagged" | AuditFlagType;

interface LineRowData {
  item: BillLineItem;
  findings: AuditFinding[];
  medicareTotal: number | null;
  selectedReduction: number;
  fairTarget: number;
}

const FILTER_ORDER: readonly LedgerFilter[] = [
  "all",
  "flagged",
  "duplicate",
  "unbundling",
  "markup",
  "upcoding",
  "nsa",
];

const FILTER_LABELS: Record<LedgerFilter, string> = {
  all: "All",
  flagged: "Flagged",
  duplicate: "Duplicate",
  unbundling: "Unbundling",
  markup: "Markup",
  upcoding: "Upcoding",
  nsa: "NSA",
};

const FLAG_PILLS: Record<
  AuditFlagType,
  { label: string; className: string }
> = {
  duplicate: {
    label: "DUPLICATE",
    className: "border-stamp/40 bg-stamp-soft text-stamp",
  },
  unbundling: {
    label: "UNBUNDLED",
    className: "border-amber/40 bg-amber-soft text-amber",
  },
  markup: {
    label: "MARKUP",
    className: "border-amber/40 bg-amber-soft text-amber",
  },
  upcoding: {
    label: "UPCODING",
    className: "border-stamp/40 bg-stamp-soft text-stamp",
  },
  nsa: {
    label: "POTENTIAL BILLING PROTECTION",
    className: "border-stamp bg-stamp text-white",
  },
};

const FAIR_PILL = {
  label: "FAIR",
  className: "border-verified/35 bg-verified-soft text-verified",
};

const NO_REFERENCE_PILL = {
  label: "NO REFERENCE AVAILABLE",
  className: "border-rule bg-paper/70 text-ink-muted",
};

const RATE_SETTING_LABELS: Record<BenchmarkRateSetting, string> = {
  "pfs-facility": "PFS facility",
  "pfs-nonfacility": "PFS non-facility / global",
  opps: "OPPS facility",
  clfs: "Clinical lab fee schedule",
  anesthesia: "Anesthesia base/units",
};

const FIELD_CLASS =
  "w-full rounded-lg border border-rule bg-paper/35 px-3 py-2 text-sm text-ink placeholder:text-ink-muted/55 transition focus:border-stamp/50 focus:bg-card focus:outline-none focus:ring-2 focus:ring-stamp/15";

function findingReduction(finding: AuditFinding, billedCents: number): number {
  return Math.min(billedCents, Math.max(0, finding.estimatedOverchargeCents));
}

function selectedReductionForLine(
  item: BillLineItem,
  findings: readonly AuditFinding[],
  selectedFindingIds: Set<string>,
): number {
  let strongest = 0;
  for (const finding of findings) {
    if (!selectedFindingIds.has(finding.id)) {
      continue;
    }
    strongest = Math.max(strongest, findingReduction(finding, item.billedCents));
  }
  return strongest;
}

function formatModifiers(item: BillLineItem): string {
  return item.modifiers.length > 0
    ? item.modifiers.map((modifier) => `-${modifier}`).join(" ")
    : "";
}

function FlagPill({
  type,
}: {
  type: AuditFlagType | "fair" | "no-reference";
}) {
  const config =
    type === "fair"
      ? FAIR_PILL
      : type === "no-reference"
        ? NO_REFERENCE_PILL
        : FLAG_PILLS[type];
  return (
    <span
      className={`inline-flex items-center rounded-[3px] border-2 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] shadow-[inset_0_0_0_1px_rgba(255,253,249,0.55)] ${config.className}`}
    >
      {config.label}
    </span>
  );
}

function LineDisputeCheckbox({
  lineFindings,
  selectedFindingIds,
  onSetFindingsSelected,
}: {
  lineFindings: readonly AuditFinding[];
  selectedFindingIds: Set<string>;
  onSetFindingsSelected: (findingIds: string[], selected: boolean) => void;
}) {
  const allSelected =
    lineFindings.length > 0 &&
    lineFindings.every((finding) => selectedFindingIds.has(finding.id));
  const someSelected = lineFindings.some((finding) =>
    selectedFindingIds.has(finding.id),
  );

  return (
    <input
      type="checkbox"
      checked={allSelected}
      ref={(element) => {
        if (element) {
          element.indeterminate = someSelected && !allSelected;
        }
      }}
      onClick={(event) => event.stopPropagation()}
      onChange={() =>
        onSetFindingsSelected(
          lineFindings.map((finding) => finding.id),
          !allSelected,
        )
      }
      aria-label={
        allSelected
          ? "Deselect all findings on this line"
          : "Select all findings on this line"
      }
      className="h-4 w-4 cursor-pointer rounded border-rule accent-stamp"
    />
  );
}

function ComparisonBar({
  label,
  valueCents,
  maxCents,
  tone,
}: {
  label: string;
  valueCents: number;
  maxCents: number;
  tone: "verified" | "amber" | "stamp";
}) {
  const widthPercent =
    maxCents > 0
      ? Math.max(
          valueCents > 0 ? 2 : 0,
          Math.round((valueCents * 100) / maxCents),
        )
      : 0;
  const barClass =
    tone === "verified"
      ? "bg-verified"
      : tone === "amber"
        ? "bg-amber"
        : "bg-stamp";

  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-medium text-ink">{label}</span>
        <span className="mono-tabular font-semibold text-ink">
          {formatCents(valueCents)}
        </span>
      </div>
      <div
        className="mt-1 h-2.5 overflow-hidden rounded-full bg-rule/45"
        role="img"
        aria-label={`${label}: ${formatCents(valueCents)}`}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${barClass}`}
          style={{ width: `${widthPercent}%` }}
        />
      </div>
    </div>
  );
}

function RedPenDetailPanel({
  item,
  findings,
  selectedFindingIds,
  onToggleFinding,
}: {
  item: BillLineItem;
  findings: readonly AuditFinding[];
  selectedFindingIds: Set<string>;
  onToggleFinding: (findingId: string) => void;
}) {
  const benchmark = getCptBenchmark(item.cptCode);
  const medicareTotal = benchmark
    ? benchmark.medicareRefCents * item.quantity
    : null;
  const fairTarget2x = medicareTotal !== null ? medicareTotal * 2 : null;
  const maxValue = Math.max(
    medicareTotal ?? 0,
    fairTarget2x ?? 0,
    item.billedCents,
    1,
  );

  // Which selected finding actually contributes this line's capped reduction?
  let appliedFindingId: string | null = null;
  let appliedReduction = -1;
  for (const finding of findings) {
    if (!selectedFindingIds.has(finding.id)) {
      continue;
    }
    const reduction = findingReduction(finding, item.billedCents);
    if (reduction > appliedReduction) {
      appliedReduction = reduction;
      appliedFindingId = finding.id;
    }
  }

  return (
    <div className="rounded-xl border border-l-4 border-stamp/20 border-l-stamp bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stamp">
            Red-Pen Detail
          </p>
          <h4 className="mt-1 font-serif text-lg font-medium leading-snug text-ink">
            {item.description}
          </h4>
        </div>
        <span className="mono-tabular rounded-md border border-rule bg-paper/60 px-2 py-1 text-[11px] text-ink-muted">
          CPT {item.cptCode}
          {item.modifiers.length > 0 ? ` · ${formatModifiers(item)}` : ""} · Qty{" "}
          {item.quantity}
        </span>
      </div>

      {findings.length > 0 ? (
        <div className="mt-4 space-y-3">
          {findings.map((finding) => {
            const isSelected = selectedFindingIds.has(finding.id);
            const reduction = findingReduction(finding, item.billedCents);
            return (
              <div
                key={finding.id}
                className={`rounded-lg border p-3.5 transition ${
                  isSelected
                    ? "border-stamp/25 bg-stamp-soft/35"
                    : "border-rule bg-paper/25 opacity-70"
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onToggleFinding(finding.id)}
                    aria-label={`${isSelected ? "Deselect" : "Select"} finding: ${finding.title}`}
                    className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-rule accent-stamp"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <FlagPill type={finding.type} />
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          finding.severity === "high"
                            ? "bg-stamp-soft text-stamp"
                            : "bg-amber-soft text-amber"
                        }`}
                      >
                        {finding.severity} severity
                      </span>
                      {findings.length > 1 && appliedFindingId === finding.id ? (
                        <span className="rounded-full border border-verified/25 bg-verified-soft px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-verified">
                          Applied to total
                        </span>
                      ) : null}
                      <span className="mono-tabular ml-auto text-xs font-semibold text-ink">
                        −{formatCents(reduction)}
                      </span>
                    </div>

                    <h5 className="mt-2 text-sm font-semibold leading-5 text-ink">
                      {finding.title}
                    </h5>
                    <p className="mt-1.5 text-sm leading-6 text-ink-muted">
                      {finding.explanation}
                    </p>

                    <div className="mt-2.5 flex items-start gap-1.5 rounded-md border border-rule bg-card/80 px-2.5 py-2 text-xs leading-5 text-ink-muted">
                      <Info
                        className="mt-0.5 h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <p>
                        <span className="font-semibold text-ink">
                          Citation:
                        </span>{" "}
                        {finding.citation}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-verified/25 bg-verified-soft p-3.5 text-sm leading-6 text-verified">
          <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            No billing-check findings on this line. The billed charge sits at or
            below the audit thresholds; the benchmark comparison is shown for
            reference.
          </p>
        </div>
      )}

      <div className="mt-5 border-t border-rule pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
            Benchmark comparison
          </h5>
          <span className="text-[11px] text-ink-muted">
            {benchmark
              ? `Illustrative CMS benchmark · ${RATE_SETTING_LABELS[benchmark.rateSetting]}`
              : "No CMS benchmark on file"}
          </span>
        </div>

        <div className="mt-3 space-y-2.5">
          {medicareTotal !== null && fairTarget2x !== null ? (
            <>
              <ComparisonBar
                label="CMS Medicare Ref"
                valueCents={medicareTotal}
                maxCents={maxValue}
                tone="verified"
              />
              <ComparisonBar
                label="2× Negotiation Target"
                valueCents={fairTarget2x}
                maxCents={maxValue}
                tone="amber"
              />
            </>
          ) : null}
          <ComparisonBar
            label="Hospital Billed"
            valueCents={item.billedCents}
            maxCents={maxValue}
            tone="stamp"
          />
        </div>

        <p className="mt-2.5 text-[11px] leading-5 text-ink-muted">
          Bars are scaled to the largest value on this line. The 2× marker is
          the commercial negotiation target used for markup and potential
          billing protection findings, not a Medicare payment.
        </p>
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof ReceiptText;
  tone: "paper" | "stamp" | "verified";
}) {
  const toneClass =
    tone === "stamp"
      ? "border-stamp bg-stamp text-white"
      : tone === "verified"
        ? "border-verified/25 bg-verified-soft text-verified"
        : "border-rule bg-card text-ink";
  const labelClass =
    tone === "stamp" ? "text-white/75" : "text-ink-muted";
  const hintClass =
    tone === "stamp"
      ? "text-white/75"
      : tone === "verified"
        ? "text-verified/80"
        : "text-ink-muted";
  const iconClass =
    tone === "stamp"
      ? "border-white/20 bg-white/10 text-white"
      : tone === "verified"
        ? "border-verified/20 bg-card/60 text-verified"
        : "border-rule bg-paper/70 text-ink-muted";

  return (
    <div className={`rounded-xl border p-3 sm:p-5 ${toneClass}`}>
      <div className="flex items-start justify-between gap-2 sm:gap-3">
        <p
          className={`text-[9px] font-semibold uppercase leading-4 tracking-[0.14em] sm:text-[10px] sm:tracking-[0.18em] ${labelClass}`}
        >
          {label}
        </p>
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border sm:h-8 sm:w-8 ${iconClass}`}
        >
          <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
        </span>
      </div>
      <p className="mono-tabular mt-2 text-lg font-semibold leading-none tracking-[-0.03em] sm:mt-3 sm:text-[1.9rem]">
        {value}
      </p>
      <p
        className={`mt-1.5 text-[10px] leading-4 sm:mt-2 sm:text-xs sm:leading-5 ${hintClass}`}
      >
        {hint}
      </p>
    </div>
  );
}

function formatCentsForInput(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function parseBilledDollars(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,\s]/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return Math.round(value * 100);
}

function formatTokPerSec(tokensPerSec: number | null): string {
  if (tokensPerSec === null || !Number.isFinite(tokensPerSec)) {
    return "—";
  }
  return tokensPerSec >= 100
    ? String(Math.round(tokensPerSec))
    : tokensPerSec.toFixed(1);
}

function parseFormModifiers(raw: string): string[] {
  return raw
    .split(/[,\s;/|]+/)
    .map((part) => part.trim().replace(/^[-–—]+/, "").toUpperCase())
    .filter((part) => part.length > 0);
}

export function AuditLedger({
  report,
  selectedFindingIds,
  onToggleFinding,
  onSetFindingsSelected,
  onSelectAllFindings,
  onSelectPricingOnly,
  onSelectBillingChecks,
  onClearAllFindings,
  onAddItem,
  onUpdateItem,
  onRemoveItem,
  scanTelemetry = null,
  sourceNote = null,
}: AuditLedgerProps) {
  const [filter, setFilter] = useState<LedgerFilter>("all");
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [addLineOpen, setAddLineOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [showStickyBar, setShowStickyBar] = useState(false);
  const [inActionKit, setInActionKit] = useState(false);
  const summaryRef = useRef<HTMLElement>(null);

  // Add/edit line form state (prefilled from the active bill's first line).
  const [newDate, setNewDate] = useState(
    () => report.items[0]?.serviceDate ?? "",
  );
  const [newCpt, setNewCpt] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newBilled, setNewBilled] = useState("");
  const [newQuantity, setNewQuantity] = useState("1");
  const [newModifier, setNewModifier] = useState("");
  const [newProviderType, setNewProviderType] =
    useState<ProviderTypeValue>("");
  const [newNetworkStatus, setNewNetworkStatus] =
    useState<NetworkStatusValue>("unknown");
  const [addError, setAddError] = useState<string | null>(null);

  // Show the sticky savings bar only after the KPI cards leave the viewport.
  useEffect(() => {
    const element = summaryRef.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      return;
    }

    let observer: IntersectionObserver | null = null;

    const setupObserver = () => {
      const rawHeaderHeight = getComputedStyle(document.documentElement)
        .getPropertyValue("--bd-header-height")
        .trim();
      const headerHeight = Number.parseFloat(rawHeaderHeight) || 64;
      observer?.disconnect();
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (entry) {
            setShowStickyBar(!entry.isIntersecting);
          }
        },
        {
          rootMargin: `-${Math.max(0, Math.round(headerHeight) - 1)}px 0px 0px 0px`,
          threshold: 0,
        },
      );
      observer.observe(element);
    };

    setupObserver();
    window.addEventListener("resize", setupObserver);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", setupObserver);
    };
  }, []);

  // Track whether the Action Kit is currently in view to flip the sticky CTA.
  useEffect(() => {
    const target = document.getElementById("action-kit");
    if (!target || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInActionKit(entry.isIntersecting);
        }
      },
      {
        rootMargin: "-72px 0px -40% 0px",
        threshold: 0,
      },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  const findingsByLine = new Map<string, AuditFinding[]>();
  for (const finding of report.findings) {
    const list = findingsByLine.get(finding.lineItemId) ?? [];
    list.push(finding);
    findingsByLine.set(finding.lineItemId, list);
  }

  const totals = computeSelectedTotals(report, selectedFindingIds);
  const selectedFindingCount = report.findings.filter((finding) =>
    selectedFindingIds.has(finding.id),
  ).length;
  const totalFindings = report.findings.length;
  const allFindingsSelected =
    totalFindings > 0 && selectedFindingCount === totalFindings;
  const noFindingsSelected = selectedFindingCount === 0;
  const isReviewedSubtotal = report.totalBasis === "reviewed-subtotal";
  const flaggedChargeCount = report.items.filter(
    (item) => (findingsByLine.get(item.id)?.length ?? 0) > 0,
  ).length;
  const pricingOnlyIds = report.findings
    .filter((finding) => finding.type === "markup")
    .map((finding) => finding.id);
  const billingCheckIds = report.findings
    .filter((finding) => finding.type !== "markup")
    .map((finding) => finding.id);
  const isExactGroupSelected = (ids: string[]) =>
    ids.length > 0 &&
    selectedFindingCount === ids.length &&
    ids.every((id) => selectedFindingIds.has(id));
  const pricingOnlySelected = isExactGroupSelected(pricingOnlyIds);
  const billingChecksSelected = isExactGroupSelected(billingCheckIds);

  const filterCounts: Record<LedgerFilter, number> = {
    all: report.items.length,
    flagged: 0,
    duplicate: 0,
    unbundling: 0,
    markup: 0,
    upcoding: 0,
    nsa: 0,
  };

  for (const item of report.items) {
    const lineFindings = findingsByLine.get(item.id) ?? [];
    if (lineFindings.length > 0) {
      filterCounts.flagged += 1;
    }
    const typesOnLine = new Set(lineFindings.map((finding) => finding.type));
    for (const type of typesOnLine) {
      filterCounts[type] += 1;
    }
  }

  const filteredItems = report.items.filter((item) => {
    if (filter === "all") {
      return true;
    }
    const lineFindings = findingsByLine.get(item.id) ?? [];
    if (filter === "flagged") {
      return lineFindings.length > 0;
    }
    return lineFindings.some((finding) => finding.type === filter);
  });

  const rows: LineRowData[] = filteredItems.map((item) => {
    const findings = findingsByLine.get(item.id) ?? [];
    const benchmark = getCptBenchmark(item.cptCode);
    const medicareTotal = benchmark
      ? benchmark.medicareRefCents * item.quantity
      : null;
    const selectedReduction = selectedReductionForLine(
      item,
      findings,
      selectedFindingIds,
    );
    return {
      item,
      findings,
      medicareTotal,
      selectedReduction,
      fairTarget: item.billedCents - selectedReduction,
    };
  });

  const toggleExpanded = (itemId: string) => {
    setExpandedItemId((current) => (current === itemId ? null : itemId));
  };

  const handleAddLine = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const cptCode = newCpt.trim().toUpperCase();
    if (!/^(?:\d{5}|[A-Z]\d{4})$/.test(cptCode)) {
      setAddError(
        "Enter a valid 5-character CPT or HCPCS code, such as 99285 or G0463.",
      );
      return;
    }

    // Existing undated charges may stay undated when edited; new lines still
    // require a date.
    if (!newDate.trim() && !editingItemId) {
      setAddError("Add a service date for the new line.");
      return;
    }

    const billedCents = parseBilledDollars(newBilled);
    if (billedCents === null) {
      setAddError(
        "Enter a billed dollar amount greater than zero, such as 1,650.00.",
      );
      return;
    }

    if (!/^\d+$/.test(newQuantity.trim())) {
      setAddError("Quantity must be a whole number of 1 or more.");
      return;
    }
    const quantity = Number(newQuantity.trim());
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      setAddError("Quantity must be a whole number of 1 or more.");
      return;
    }

    const modifiers = parseFormModifiers(newModifier);
    if (modifiers.some((modifier) => !/^[A-Z0-9]{1,4}$/.test(modifier))) {
      setAddError(
        "Use short modifier codes such as 59, 91, 26, TC, or XE.",
      );
      return;
    }

    const editingItem = editingItemId
      ? report.items.find((item) => item.id === editingItemId) ?? null
      : null;

    let id = editingItem?.id ?? "";
    if (!id) {
      const existingIds = new Set(report.items.map((item) => item.id));
      let nextIdNumber = report.items.length + 1;
      id = `manual-${nextIdNumber}`;
      while (existingIds.has(id)) {
        nextIdNumber += 1;
        id = `manual-${nextIdNumber}`;
      }
    }

    const description = newDescription.trim() || `CPT ${cptCode}`;
    const nextItem: BillLineItem = {
      id,
      serviceDate: newDate,
      cptCode,
      modifiers,
      description,
      quantity,
      billedCents,
    };
    if (editingItem?.isEmergency !== undefined) {
      nextItem.isEmergency = editingItem.isEmergency;
    }
    if (newProviderType) {
      nextItem.providerType = newProviderType;
    }
    if (newNetworkStatus === "in") {
      nextItem.inNetwork = true;
    } else if (newNetworkStatus === "out") {
      nextItem.inNetwork = false;
    }

    if (editingItem) {
      onUpdateItem(nextItem);
    } else {
      onAddItem(nextItem);
    }
    setAddError(null);
    setAddLineOpen(false);
    setEditingItemId(null);
    setFilter("all");
    setExpandedItemId(nextItem.id);
    setNewCpt("");
    setNewDescription("");
    setNewBilled("");
    setNewModifier("");
    setNewProviderType("");
    setNewNetworkStatus("unknown");
  };

  const handleOpenAddLine = () => {
    setEditingItemId(null);
    setNewDate(report.items[0]?.serviceDate ?? newDate);
    setNewCpt("");
    setNewDescription("");
    setNewBilled("");
    setNewQuantity("1");
    setNewModifier("");
    setNewProviderType("");
    setNewNetworkStatus("unknown");
    setAddError(null);
    setAddLineOpen(true);
  };

  const handleOpenEditLine = (item: BillLineItem) => {
    setEditingItemId(item.id);
    setNewDate(item.serviceDate);
    setNewCpt(item.cptCode);
    setNewDescription(item.description);
    setNewBilled(formatCentsForInput(item.billedCents));
    setNewQuantity(String(item.quantity));
    setNewModifier(item.modifiers.join(" "));
    setNewProviderType(item.providerType ?? "");
    setNewNetworkStatus(
      item.inNetwork === true
        ? "in"
        : item.inNetwork === false
          ? "out"
          : "unknown",
    );
    setAddError(null);
    setAddLineOpen(true);
  };

  const handleCloseLineModal = () => {
    setAddLineOpen(false);
    setEditingItemId(null);
    setAddError(null);
  };

  const handleRemoveLine = (itemId: string) => {
    if (expandedItemId === itemId) {
      setExpandedItemId(null);
    }
    onRemoveItem(itemId);
  };

  return (
    <div className="space-y-5">
      {scanTelemetry ? (
        <div className="flex">
          <div
            className={`inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-full border px-3.5 py-1.5 font-mono text-[11px] leading-5 ${
              scanTelemetry.mode === "fireworks"
                ? "border-stamp/30 bg-stamp-soft text-stamp"
                : "border-rule bg-card text-ink-muted"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {scanTelemetry.mode === "fireworks" ? (
              <span>
                Extracted{" "}
                <strong className="font-semibold">
                  {scanTelemetry.lineCount} lines
                </strong>{" "}
                · {scanTelemetry.latencyMs} ms ·{" "}
                {formatTokPerSec(scanTelemetry.tokensPerSec)} tok/s ·{" "}
                {shortModelName(scanTelemetry.model)}
                {scanTelemetry.sourceLabel
                  ? ` · ${scanTelemetry.sourceLabel}`
                  : ""}
              </span>
            ) : (
              <span>
                Parsed{" "}
                <strong className="font-semibold">
                  {scanTelemetry.lineCount} lines
                </strong>{" "}
                locally · {scanTelemetry.latencyMs} ms · deterministic ·{" "}
                {scanTelemetry.sourceLabel || "local parser"}
              </span>
            )}
          </div>
        </div>
      ) : null}

      {report.importWarnings && report.importWarnings.length > 0 ? (
        <div className="rounded-xl border border-amber/25 bg-amber-soft/55 px-3.5 py-2.5 text-xs leading-5 text-ink-muted">
          <span className="font-semibold text-amber">
            Import review notes:{" "}
          </span>
          {report.importWarnings.join(" ")}
        </div>
      ) : null}

      {/* Ledger heading */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-stamp">
            <span className="h-px w-7 bg-stamp" aria-hidden="true" />
            Audit Ledger
          </p>
          <h1 className="mt-2 font-serif text-3xl font-medium leading-[1.02] tracking-[-0.03em] text-ink sm:text-4xl lg:text-5xl">
            {report.billTitle}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
            <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{report.facilityName}</span>
            <span className="text-rule" aria-hidden="true">
              /
            </span>
            <span className="mono-tabular text-xs">
              {report.items.length} line items
            </span>
          </p>
        </div>
        <div className="flex flex-col items-start gap-2 lg:items-end">
          <p className="max-w-sm text-xs leading-5 text-ink-muted lg:text-right">
            Every dollar figure is calculated in integer cents. Benchmarks are
            illustrative CY 2025 CMS Medicare references.
          </p>
          <button
            type="button"
            onClick={() => setSourcesOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-card px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Sources &amp; Math
          </button>
        </div>
      </div>

      {/* Summary strip */}
      <section
        ref={summaryRef}
        aria-label="Ledger summary"
        className="grid auto-rows-fr grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <SummaryCard
          label={isReviewedSubtotal ? "Reviewed Subtotal" : "Total Billed"}
          value={formatCents(totals.totalBilledCents)}
          hint={
            isReviewedSubtotal
              ? `${report.items.length} reviewed line${report.items.length === 1 ? "" : "s"} — not a complete statement total`
              : `${report.items.length} itemized line${report.items.length === 1 ? "" : "s"} on the statement`
          }
          icon={ReceiptText}
          tone="paper"
        />
        <SummaryCard
          label="Amount to Question"
          value={formatCents(totals.totalFlaggedOverchargeCents)}
          hint="Selected billing checks and negotiation estimates"
          icon={BadgeDollarSign}
          tone="stamp"
        />
        <SummaryCard
          label="Illustrative Negotiation Target"
          value={formatCents(totals.totalFairTargetCents)}
          hint="Billed minus selected reductions (illustrative benchmark)"
          icon={Scale}
          tone="verified"
        />

        <div className="rounded-xl border border-rule bg-card p-3 text-ink sm:p-5">
          <div className="flex items-start justify-between gap-2 sm:gap-3">
            <p className="text-[9px] font-semibold uppercase leading-4 tracking-[0.14em] text-ink-muted sm:text-[10px] sm:tracking-[0.18em]">
              Flagged Findings
            </p>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rule bg-paper/70 text-ink-muted sm:h-8 sm:w-8">
              <Flag className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            </span>
          </div>
          <p className="mono-tabular mt-2 text-lg font-semibold leading-none tracking-[-0.03em] sm:mt-3 sm:text-[1.9rem]">
            {selectedFindingCount} / {totalFindings}
          </p>
          <p className="mt-1.5 text-[10px] leading-4 text-ink-muted sm:mt-2 sm:text-xs sm:leading-5">
            {totalFindings} findings across {flaggedChargeCount} charges ·{" "}
            {selectedFindingCount} selected
          </p>
        </div>
      </section>

      {/* Sticky mini-savings bar: appears only after the KPI cards scroll away */}
      {showStickyBar ? (
        <div
          style={{ top: "calc(var(--bd-header-height, 68px) + 6px)" }}
          className="pointer-events-none fixed inset-x-0 z-30 mx-auto w-full max-w-7xl px-3 sm:px-6 lg:px-8"
        >
          <div className="pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-rule/90 bg-card/95 px-3 py-2.5 shadow-[0_12px_30px_-22px_rgba(20,25,24,0.55)] backdrop-blur-sm sm:flex-nowrap sm:justify-between sm:px-4">
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
              <p className="flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                  Amount to Question
                </span>
                <span className="mono-tabular text-sm font-bold text-stamp">
                  {formatCents(totals.totalFlaggedOverchargeCents)}
                </span>
              </p>
              <span
                className="hidden h-4 w-px bg-rule sm:block"
                aria-hidden="true"
              />
              <p className="flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                  Negotiation Target
                </span>
                <span className="mono-tabular text-sm font-bold text-verified">
                  {formatCents(totals.totalFairTargetCents)}
                </span>
              </p>
              <span
                className="hidden h-4 w-px bg-rule sm:block"
                aria-hidden="true"
              />
              <p className="whitespace-nowrap text-xs text-ink-muted">
                <span className="mono-tabular font-semibold text-ink">
                  {selectedFindingCount} / {totalFindings}
                </span>{" "}
                findings
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                const targetId = inActionKit
                  ? "itemized-receipt"
                  : "action-kit";
                document
                  .getElementById(targetId)
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-stamp/30 bg-stamp-soft px-3 py-1.5 text-xs font-semibold text-stamp transition hover:border-stamp/50 hover:bg-stamp-soft/70"
            >
              {inActionKit ? "Back to Charges ↑" : "Jump to Action Kit ↓"}
            </button>
          </div>
        </div>
      ) : null}

      {/* Receipt card */}
      <section
        id="itemized-receipt"
        style={{
          scrollMarginTop: "calc(var(--bd-header-height, 68px) + 84px)",
        }}
        className="overflow-hidden rounded-2xl border border-rule bg-card shadow-[0_20px_55px_-38px_rgba(20,25,24,0.45)]"
      >
        <div className="border-b border-rule bg-paper/45 px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h2 className="font-serif text-2xl font-medium tracking-[-0.02em] text-ink">
                Itemized receipt
              </h2>
              <p className="mt-1 max-w-xl text-xs leading-5 text-ink-muted">
                Click any row to open the red-pen detail. Use a row checkbox to
                select or deselect every finding on that line.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-muted">
                Select
              </span>
              <button
                type="button"
                onClick={onSelectAllFindings}
                aria-pressed={allFindingsSelected}
                disabled={totalFindings === 0}
                className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  allFindingsSelected
                    ? "border-ink bg-ink text-card"
                    : "border-rule bg-card text-ink-muted hover:border-stamp/35 hover:text-ink"
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={onSelectBillingChecks}
                aria-pressed={billingChecksSelected}
                disabled={billingCheckIds.length === 0}
                className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  billingChecksSelected
                    ? "border-ink bg-ink text-card"
                    : "border-rule bg-card text-ink-muted hover:border-stamp/35 hover:text-ink"
                }`}
              >
                Billing checks
              </button>
              <button
                type="button"
                onClick={onSelectPricingOnly}
                aria-pressed={pricingOnlySelected}
                disabled={pricingOnlyIds.length === 0}
                className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  pricingOnlySelected
                    ? "border-ink bg-ink text-card"
                    : "border-rule bg-card text-ink-muted hover:border-stamp/35 hover:text-ink"
                }`}
              >
                Pricing only
              </button>
              <button
                type="button"
                onClick={onClearAllFindings}
                disabled={noFindingsSelected}
                className="rounded-md border border-rule bg-card px-2.5 py-1.5 text-[11px] font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
              >
                Clear all
              </button>
              <button
                type="button"
                onClick={handleOpenAddLine}
                className="inline-flex items-center gap-1.5 rounded-md border border-stamp/30 bg-stamp-soft px-2.5 py-1.5 text-xs font-semibold text-stamp transition hover:border-stamp/50 hover:bg-stamp-soft/70"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Line
              </button>
            </div>
          </div>

          <div className="mt-3 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div
              role="group"
              aria-label="Filter line items"
              className="flex w-max min-w-full flex-nowrap items-center gap-1.5"
            >
              {FILTER_ORDER.map((filterKey) => {
                const isActive = filter === filterKey;
                return (
                  <button
                    key={filterKey}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setFilter(filterKey)}
                    className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                      isActive
                        ? "border-ink bg-ink text-card"
                        : "border-rule bg-card text-ink-muted hover:border-stamp/35 hover:text-ink"
                    }`}
                  >
                    {FILTER_LABELS[filterKey]}
                    <span
                      className={`mono-tabular rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                        isActive
                          ? "bg-card/15 text-card"
                          : "bg-paper text-ink-muted"
                      }`}
                    >
                      {filterCounts[filterKey]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-rule bg-paper/60 text-ink-muted">
              <ListChecks className="h-5 w-5" aria-hidden="true" />
            </span>
            <h3 className="mt-3 font-serif text-2xl font-medium text-ink">
              No lines match this filter
            </h3>
            <p className="mt-1 max-w-sm text-sm leading-6 text-ink-muted">
              There are no itemized lines in the “{FILTER_LABELS[filter]}” view
              on this statement.
            </p>
            <button
              type="button"
              onClick={() => setFilter("all")}
              className="mt-4 inline-flex items-center gap-2 rounded-lg border border-ink bg-ink px-4 py-2 text-sm font-semibold text-card transition hover:bg-ink/90"
            >
              Show all line items
            </button>
          </div>
        ) : (
          <>
            {/* Desktop ruled-paper table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full min-w-[1120px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-rule bg-paper/30 text-[10px] uppercase tracking-[0.16em] text-ink-muted">
                    <th scope="col" className="w-10 px-3 py-3 font-semibold">
                      <span className="sr-only">Select findings</span>
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Date
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      CPT / HCPCS
                    </th>
                    <th scope="col" className="px-3 py-3 font-semibold">
                      Description
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-3 text-right font-semibold"
                    >
                      Billed
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-3 text-right font-semibold"
                    >
                      CMS Medicare
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-3 text-right font-semibold"
                    >
                      Negotiation target
                    </th>
                    <th
                      scope="col"
                      className="px-3 py-3 text-right font-semibold"
                    >
                      Flags
                    </th>
                    <th scope="col" className="w-9 px-2 py-3">
                      <span className="sr-only">Edit line</span>
                    </th>
                    <th scope="col" className="w-9 px-2 py-3">
                      <span className="sr-only">Remove line</span>
                    </th>
                    <th scope="col" className="w-9 px-2 py-3">
                      <span className="sr-only">Expand details</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const { item, findings, medicareTotal } = row;
                    const isExpanded = expandedItemId === item.id;
                    return (
                      <Fragment key={item.id}>
                        <tr
                          tabIndex={0}
                          aria-expanded={isExpanded}
                          onClick={() => toggleExpanded(item.id)}
                          onKeyDown={(event) => {
                            if (
                              event.target === event.currentTarget &&
                              (event.key === "Enter" || event.key === " ")
                            ) {
                              event.preventDefault();
                              toggleExpanded(item.id);
                            }
                          }}
                          className={`cursor-pointer border-b border-rule/80 align-top transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-stamp/30 ${
                            isExpanded
                              ? "bg-paper/70"
                              : "bg-card hover:bg-paper/40"
                          }`}
                        >
                          <td className="px-3 py-3.5">
                            {findings.length > 0 ? (
                              <LineDisputeCheckbox
                                lineFindings={findings}
                                selectedFindingIds={selectedFindingIds}
                                onSetFindingsSelected={onSetFindingsSelected}
                              />
                            ) : (
                              <span
                                className="block h-4 w-4"
                                aria-hidden="true"
                              />
                            )}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5">
                            <span className="mono-tabular text-xs text-ink-muted">
                              {item.serviceDate || "—"}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="mono-tabular inline-flex items-center rounded-md border border-ink/15 bg-ink px-2 py-1 text-xs font-semibold tracking-wide text-card">
                                {item.cptCode}
                              </span>
                              {item.modifiers.map((modifier) => (
                                <span
                                  key={modifier}
                                  className="mono-tabular rounded border border-amber/25 bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber"
                                >
                                  -{modifier}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="min-w-[14rem] px-3 py-3.5">
                            <p className="text-sm font-medium leading-5 text-ink">
                              {item.description}
                            </p>
                            <p className="mt-1 text-xs text-ink-muted">
                              Qty{" "}
                              <span className="mono-tabular">
                                {item.quantity}
                              </span>{" "}
                              ·{" "}
                              {findings.length > 0
                                ? `${findings.length} finding${findings.length === 1 ? "" : "s"}`
                                : "No flags"}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 text-right">
                            <span className="mono-tabular text-sm font-semibold text-ink">
                              {formatCents(item.billedCents)}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 text-right">
                            <span className="mono-tabular text-sm text-ink-muted">
                              {medicareTotal !== null
                                ? formatCents(medicareTotal)
                                : "—"}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 text-right">
                            <span
                              className={`mono-tabular text-sm font-semibold ${
                                row.selectedReduction > 0
                                  ? "text-verified"
                                  : "text-ink"
                              }`}
                            >
                              {formatCents(row.fairTarget)}
                            </span>
                          </td>
                          <td className="px-3 py-3.5">
                            <div className="flex flex-wrap justify-end gap-1.5">
                              {findings.length > 0 ? (
                                findings.map((finding) => (
                                  <FlagPill
                                    key={finding.id}
                                    type={finding.type}
                                  />
                                ))
                              ) : (
                                <FlagPill
                                  type={
                                    medicareTotal !== null
                                      ? "fair"
                                      : "no-reference"
                                  }
                                />
                              )}
                            </div>
                          </td>
                          <td className="px-2 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                handleOpenEditLine(item);
                              }}
                              aria-label={`Edit ${item.cptCode} — ${item.description}`}
                              title="Edit line"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted transition hover:border-ink/20 hover:bg-paper hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stamp/35"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </td>
                          <td className="px-2 py-3.5 text-right">
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                handleRemoveLine(item.id);
                              }}
                              aria-label={`Remove ${item.cptCode} — ${item.description}`}
                              title="Remove line"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted transition hover:border-stamp/25 hover:bg-stamp-soft hover:text-stamp focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stamp/35"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </td>
                          <td className="px-2 py-3.5 text-right">
                            <ChevronDown
                              className={`ml-auto h-4 w-4 text-ink-muted transition-transform ${
                                isExpanded ? "rotate-180" : ""
                              }`}
                              aria-hidden="true"
                            />
                          </td>
                        </tr>

                        {isExpanded ? (
                          <tr className="border-b border-rule bg-paper/35">
                            <td colSpan={11} className="px-4 pb-5 pt-2 sm:px-5">
                              <RedPenDetailPanel
                                item={item}
                                findings={findings}
                                selectedFindingIds={selectedFindingIds}
                                onToggleFinding={onToggleFinding}
                              />
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile receipt cards */}
            <div className="space-y-3 p-4 lg:hidden">
              {rows.map((row) => {
                const { item, findings, medicareTotal } = row;
                const isExpanded = expandedItemId === item.id;
                return (
                  <article
                    key={item.id}
                    className={`overflow-hidden rounded-xl border transition ${
                      isExpanded
                        ? "border-stamp/30 bg-paper/40"
                        : "border-rule bg-card"
                    }`}
                  >
                    <div className="flex items-start gap-3 p-4">
                      <div className="pt-0.5">
                        {findings.length > 0 ? (
                          <LineDisputeCheckbox
                            lineFindings={findings}
                            selectedFindingIds={selectedFindingIds}
                            onSetFindingsSelected={onSetFindingsSelected}
                          />
                        ) : (
                          <span
                            className="block h-4 w-4"
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleExpanded(item.id)}
                        aria-expanded={isExpanded}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="mono-tabular inline-flex items-center rounded-md border border-ink/15 bg-ink px-2 py-1 text-xs font-semibold tracking-wide text-card">
                            {item.cptCode}
                          </span>
                          {item.modifiers.map((modifier) => (
                            <span
                              key={modifier}
                              className="mono-tabular rounded border border-amber/25 bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber"
                            >
                              -{modifier}
                            </span>
                          ))}
                          <span className="mono-tabular ml-auto text-[11px] text-ink-muted">
                            {item.serviceDate || "—"}
                          </span>
                        </div>

                        <p className="mt-2.5 text-sm font-medium leading-5 text-ink">
                          {item.description}
                        </p>
                        <p className="mt-1 text-xs text-ink-muted">
                          Qty{" "}
                          <span className="mono-tabular">{item.quantity}</span>
                        </p>

                        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-rule/80 pt-3">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                              Billed
                            </p>
                            <p className="mono-tabular mt-0.5 text-sm font-semibold text-ink">
                              {formatCents(item.billedCents)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                              CMS Medicare
                            </p>
                            <p className="mono-tabular mt-0.5 text-sm text-ink-muted">
                              {medicareTotal !== null
                                ? formatCents(medicareTotal)
                                : "—"}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                              Negotiation target
                            </p>
                            <p
                              className={`mono-tabular mt-0.5 text-sm font-semibold ${
                                row.selectedReduction > 0
                                  ? "text-verified"
                                  : "text-ink"
                              }`}
                            >
                              {formatCents(row.fairTarget)}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-start justify-end gap-1.5">
                            {findings.length > 0 ? (
                              findings.map((finding) => (
                                <FlagPill
                                  key={finding.id}
                                  type={finding.type}
                                />
                              ))
                            ) : (
                              <FlagPill
                                type={
                                  medicareTotal !== null
                                    ? "fair"
                                    : "no-reference"
                                }
                              />
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 flex-col gap-1">
                        <button
                          type="button"
                          onClick={() => handleOpenEditLine(item)}
                          aria-label={`Edit ${item.cptCode} — ${item.description}`}
                          title="Edit line"
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-rule bg-paper/60 text-ink-muted transition hover:border-ink/20 hover:bg-paper hover:text-ink"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveLine(item.id)}
                          aria-label={`Remove ${item.cptCode} — ${item.description}`}
                          title="Remove line"
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-rule bg-paper/60 text-ink-muted transition hover:border-stamp/25 hover:bg-stamp-soft hover:text-stamp"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleExpanded(item.id)}
                          aria-label={
                            isExpanded ? "Collapse details" : "Expand details"
                          }
                          aria-expanded={isExpanded}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-rule bg-paper/60 text-ink-muted transition hover:border-stamp/35 hover:text-ink"
                        >
                          <ChevronDown
                            className={`h-4 w-4 transition-transform ${
                              isExpanded ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="border-t border-rule bg-paper/35 p-3.5 sm:p-4">
                        <RedPenDetailPanel
                          item={item}
                          findings={findings}
                          selectedFindingIds={selectedFindingIds}
                          onToggleFinding={onToggleFinding}
                        />
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Benchmark Sources & Methodology modal */}
      <Modal
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        title="Benchmark Sources & Methodology"
        subtitle="Illustrative CMS benchmarks, NCCI edits, RAND commercial-pricing context, and No Surprises Act protections."
        size="lg"
      >
        <div className="space-y-4">
          {sourceNote ? (
            <div className="rounded-xl border border-stamp/20 bg-stamp-soft/35 p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-stamp">
                About this sample
              </p>
              <p className="mt-1.5 text-sm leading-6 text-ink">{sourceNote}</p>
            </div>
          ) : null}

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-rule bg-paper/35 p-4">
              <h3 className="font-serif text-lg font-medium text-ink">
                Five deterministic rules
              </h3>
              <ul className="mt-2 space-y-2 text-xs leading-5 text-ink-muted">
                <li>
                  <strong className="text-ink">Duplicate:</strong> same
                  CPT/HCPCS and service date without a distinct-service or
                  repeat-test modifier (59, 76, 77, 91, XE, XS, XP, XU).
                </li>
                <li>
                  <strong className="text-ink">NCCI unbundling:</strong> a
                  component code billed on the same date as its NCCI PTP parent
                  without modifier 59 or XE.
                </li>
                <li>
                  <strong className="text-ink">
                    Potential billing protection:
                  </strong>{" "}
                  out-of-network emergency care or ancillary services at an
                  in-network facility may be subject to No Surprises Act
                  protections; verify eligibility and coverage with the
                  provider and insurer. Fair target = 200% of Medicare (35% of
                  billed when no benchmark exists).
                </li>
                <li>
                  <strong className="text-ink">Chargemaster markup:</strong>{" "}
                  billed above 3.5× illustrative Medicare; fair target = 200%
                  of Medicare; high severity at 5× or more.
                </li>
                <li>
                  <strong className="text-ink">Level-5 ER review:</strong> 99285
                  is flagged for UB-04 and physician documentation review
                  against 99284.
                </li>
              </ul>
            </div>

            <div className="rounded-xl border border-rule bg-paper/35 p-4">
              <h3 className="font-serif text-lg font-medium text-ink">
                Arithmetic &amp; fair-target policy
              </h3>
              <ul className="mt-2 space-y-2 text-xs leading-5 text-ink-muted">
                <li>
                  All money is stored and calculated in integer cents. No
                  floating-point drift enters the audit or totals.
                </li>
                <li>
                  Selected totals take the single highest reduction per line
                  item, so overlapping flags never double-count and disputed
                  savings can never exceed the amount billed.
                </li>
                <li>
                  The 200% commercial fair target is conservative next to RAND
                  Round 5.0&apos;s finding that US commercial hospital prices
                  averaged ~254% of Medicare, while chargemaster sticker prices
                  frequently exceed 400%–1,000% of Medicare.
                </li>
                <li>
                  Benchmarks are illustrative national reference points, not
                  official quotes or a guarantee of payment.
                </li>
              </ul>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {BENCHMARK_SOURCES.map((source) => (
              <article
                key={source.id}
                className="flex flex-col rounded-xl border border-rule bg-paper/30 p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                      {source.publisher} · {source.year}
                    </p>
                    <h3 className="mt-1 font-serif text-lg font-medium leading-snug text-ink">
                      {source.title}
                    </h3>
                  </div>
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rule bg-card px-2 py-1 text-[11px] font-semibold text-stamp transition hover:border-stamp/40 hover:bg-paper"
                  >
                    Source
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                </div>
                <p className="mt-2 text-xs leading-5 text-ink-muted">
                  {source.citation}
                </p>
                <p className="mt-2 border-t border-rule/70 pt-2 text-xs leading-5 text-ink-muted">
                  <span className="font-semibold text-ink">Supports:</span>{" "}
                  {source.supports}
                </p>
              </article>
            ))}
          </div>

          <p className="rounded-lg border border-rule bg-paper/45 px-3 py-2.5 text-[11px] leading-5 text-ink-muted">
            {BENCHMARK_DISCLAIMER}
          </p>
        </div>
      </Modal>

      {/* Add / Edit Line Item modal */}
      <Modal
        open={addLineOpen}
        onClose={handleCloseLineModal}
        title={editingItemId ? "Edit Line Item" : "Add Line Item"}
        subtitle={
          editingItemId
            ? "Update this charge, provider details, or service date. The audit re-runs as soon as you save."
            : "Add a charge from a paper bill. The audit re-runs as soon as you add it."
        }
        size="md"
      >
        <form onSubmit={handleAddLine} noValidate>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
            <div className="col-span-1 sm:col-span-3">
              <label
                htmlFor="add-line-date"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Service date
              </label>
              <input
                id="add-line-date"
                type="date"
                value={newDate}
                onChange={(event) => {
                  setNewDate(event.target.value);
                  if (addError) setAddError(null);
                }}
                className={FIELD_CLASS}
              />
            </div>

            <div className="col-span-1 sm:col-span-3">
              <label
                htmlFor="add-line-cpt"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                CPT / HCPCS
              </label>
              <input
                id="add-line-cpt"
                type="text"
                value={newCpt}
                onChange={(event) => {
                  setNewCpt(event.target.value.toUpperCase());
                  if (addError) setAddError(null);
                }}
                placeholder="e.g. 70450"
                maxLength={5}
                autoComplete="off"
                spellCheck={false}
                className={`${FIELD_CLASS} mono-tabular uppercase`}
              />
            </div>

            <div className="col-span-2 sm:col-span-6">
              <label
                htmlFor="add-line-description"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Description
              </label>
              <input
                id="add-line-description"
                type="text"
                value={newDescription}
                onChange={(event) => {
                  setNewDescription(event.target.value);
                  if (addError) setAddError(null);
                }}
                placeholder="e.g. CT head without contrast"
                className={FIELD_CLASS}
              />
            </div>

            <div className="col-span-1 sm:col-span-2">
              <label
                htmlFor="add-line-billed"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Billed dollars
              </label>
              <div className="relative">
                <span
                  className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-ink-muted"
                  aria-hidden="true"
                >
                  $
                </span>
                <input
                  id="add-line-billed"
                  type="text"
                  inputMode="decimal"
                  value={newBilled}
                  onChange={(event) => {
                    setNewBilled(event.target.value);
                    if (addError) setAddError(null);
                  }}
                  placeholder="1,650.00"
                  className={`${FIELD_CLASS} mono-tabular pl-7`}
                />
              </div>
            </div>

            <div className="col-span-1 sm:col-span-1">
              <label
                htmlFor="add-line-quantity"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Qty
              </label>
              <input
                id="add-line-quantity"
                type="number"
                min={1}
                step={1}
                value={newQuantity}
                onChange={(event) => {
                  setNewQuantity(event.target.value);
                  if (addError) setAddError(null);
                }}
                className={`${FIELD_CLASS} mono-tabular`}
              />
            </div>

            <div className="col-span-2 sm:col-span-3">
              <label
                htmlFor="add-line-modifier"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Modifier
              </label>
              <input
                id="add-line-modifier"
                type="text"
                value={newModifier}
                onChange={(event) => {
                  setNewModifier(event.target.value.toUpperCase());
                  if (addError) setAddError(null);
                }}
                placeholder="Optional"
                maxLength={12}
                autoComplete="off"
                spellCheck={false}
                className={`${FIELD_CLASS} mono-tabular uppercase`}
              />
            </div>

            <div className="col-span-1 sm:col-span-3">
              <label
                htmlFor="add-line-provider-type"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Provider type
              </label>
              <select
                id="add-line-provider-type"
                value={newProviderType}
                onChange={(event) =>
                  setNewProviderType(event.target.value as ProviderTypeValue)
                }
                className={FIELD_CLASS}
              >
                <option value="">Unknown</option>
                <option value="facility">Facility</option>
                <option value="physician">Physician</option>
                <option value="ancillary">Ancillary</option>
              </select>
            </div>

            <div className="col-span-1 sm:col-span-3">
              <label
                htmlFor="add-line-network"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Provider network status
              </label>
              <select
                id="add-line-network"
                value={newNetworkStatus}
                onChange={(event) =>
                  setNewNetworkStatus(event.target.value as NetworkStatusValue)
                }
                className={FIELD_CLASS}
              >
                <option value="unknown">Unknown</option>
                <option value="in">In-network</option>
                <option value="out">Out-of-network</option>
              </select>
            </div>
          </div>

          {addError ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-stamp/25 bg-stamp-soft px-4 py-3 text-sm leading-6 text-stamp"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <p>{addError}</p>
            </div>
          ) : null}

          <div className="mt-4 flex flex-col-reverse gap-3 border-t border-rule pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-5 text-ink-muted">
              Amounts are rounded to exact cents. A blank description uses the
              CPT code.
            </p>
            <div className="flex shrink-0 justify-end gap-2">
              <button
                type="button"
                onClick={handleCloseLineModal}
                className="rounded-lg border border-rule bg-card px-3.5 py-2.5 text-sm font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-stamp bg-stamp px-4 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_-16px_rgba(200,55,45,0.9)] transition hover:bg-stamp/90"
              >
                {editingItemId ? (
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden="true" />
                )}
                {editingItemId ? "Save changes & re-audit" : "Add line & re-audit"}
              </button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
