import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  ClipboardPaste,
  Download,
  FileText,
  Flag,
  FolderOpen,
  LoaderCircle,
  LockKeyhole,
  ReceiptText,
  ScanSearch,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  UploadCloud,
} from "lucide-react";
import { SAMPLE_BILLS, sumBilledCents } from "../data/sampleBills";
import {
  auditBill,
  formatCents,
  type AuditBillInput,
} from "../lib/auditEngine";
import { downloadTextFile } from "../lib/browser";
import {
  extractBillWithFireworks,
  shortModelName,
  type ScanTelemetry,
} from "../lib/fireworksClient";
import {
  extractTextFromPdf,
  parseCsvBill,
  parseRawBillText,
} from "../lib/parsers";
import type { SampleBill } from "../types/bill";

export interface AuditLaunchOptions {
  telemetry?: ScanTelemetry;
  sourceNote?: string;
}

interface IntakeDeskProps {
  onAudit: (input: AuditBillInput, options?: AuditLaunchOptions) => void;
  fireworksApiKey: string;
  fireworksModel: string;
}

type IntakeTab = "samples" | "upload" | "paste";

interface UploadFeedback {
  kind: "error" | "success";
  message: string;
}

interface PendingScan {
  fileName: string;
  rawText: string;
  sourceLabel: string;
}

function startTimer(): number {
  return typeof performance !== "undefined" &&
    typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function elapsedMs(startedAt: number): number {
  return Math.max(1, Math.round(startTimer() - startedAt));
}

const MESSY_EXAMPLE = `St. Alder Regional Medical Center — Itemized Statement
Patient: Jane Doe   Account: A-12345
Date of Service: 03/14/2025

03/14/2025  99285  Emergency department visit, level 5  $1,850.00
2025-03-14  70450  CT head without contrast  $1,650.00
2025-03-14  70450  CT head without contrast  $1,650.00
2025-03-14  80053  Comprehensive metabolic panel  $320.00
2025-03-14  80048  Basic metabolic panel  $185.00
2025-03-14  96374  Intravenous push, initial substance  $240.00
2025-03-14  36415  Venipuncture, routine  $95.00
2025-03-14  71046  Chest X-ray, 2 views  $460.00
Total $6,450.00`;

const SAMPLE_ICONS = [Stethoscope, ScanSearch, ShieldAlert] as const;

const SAMPLE_PREVIEWS = SAMPLE_BILLS.map((bill) => {
  const report = auditBill({
    billTitle: bill.title,
    facilityName: bill.facilityName,
    isEmergency: bill.isEmergency,
    facilityInNetwork: bill.facilityInNetwork,
    items: bill.items,
  });
  return {
    flaggedFindingCount: report.findings.length,
    flaggedLineCount: new Set(
      report.findings.map((finding) => finding.lineItemId),
    ).size,
  };
});

const STEPS = [
  {
    title: "Drop PDF, CSV, or paste",
    body: "Bring an itemized statement, or start with a fictional sample bill built to expose every rule.",
  },
  {
    title: "Deterministic CPT & Medicare audit",
    body: "Five integer-cent rules check duplicates, NCCI unbundling, upcoding, NSA protection, and extreme markups.",
  },
  {
    title: "Export your dispute kit",
    body: "Toggle findings, then copy or print a dispute letter, a 3-minute phone script, and a portable JSON receipt.",
  },
] as const;

const TABS: Array<{
  id: IntakeTab;
  label: string;
  hint: string;
  icon: typeof ReceiptText;
}> = [
  {
    id: "samples",
    label: "Sample Bills",
    hint: "1-click instant load",
    icon: ReceiptText,
  },
  {
    id: "upload",
    label: "Upload Real File",
    hint: "PDF · CSV · TSV · TXT",
    icon: UploadCloud,
  },
  {
    id: "paste",
    label: "Paste Itemized Bill",
    hint: "Raw text or PDF copy",
    icon: ClipboardPaste,
  },
];

function csvField(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function buildSampleCsv(): string {
  const bill = SAMPLE_BILLS[0];
  if (!bill) {
    return "";
  }

  const header =
    "service_date,cpt_code,modifier,description,quantity,billed_amount";
  const rows = bill.items.map((item) =>
    [
      item.serviceDate,
      item.cptCode,
      csvField(item.modifiers.join(" ")),
      csvField(item.description),
      String(item.quantity),
      csvField(formatCents(item.billedCents)),
    ].join(","),
  );

  return [header, ...rows].join("\r\n");
}

function getFileKind(file: File): "pdf" | "csv" | "tsv" | "txt" | null {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";

  if (extension === "pdf" || file.type === "application/pdf") {
    return "pdf";
  }
  if (extension === "csv" || file.type === "text/csv") {
    return "csv";
  }
  if (extension === "tsv" || file.type === "text/tab-separated-values") {
    return "tsv";
  }
  if (extension === "txt" || file.type === "text/plain") {
    return "txt";
  }
  return null;
}

function cloneSampleItems(bill: SampleBill) {
  return bill.items.map((item) => ({
    ...item,
    modifiers: [...item.modifiers],
  }));
}

export function IntakeDesk({
  onAudit,
  fireworksApiKey,
  fireworksModel,
}: IntakeDeskProps) {
  const [activeTab, setActiveTab] = useState<IntakeTab>("samples");
  const fireworksConnected = fireworksApiKey.trim().length > 0;

  // Upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [isAiScanning, setIsAiScanning] = useState(false);
  const [pendingScan, setPendingScan] = useState<PendingScan | null>(null);
  const [uploadFeedback, setUploadFeedback] = useState<UploadFeedback | null>(
    null,
  );

  // Paste state
  const [pasteText, setPasteText] = useState("");
  const [isEmergency, setIsEmergency] = useState(false);
  const [facilityInNetwork, setFacilityInNetwork] = useState(true);
  const [pasteError, setPasteError] = useState<string | null>(null);

  const isBusy = isReadingFile || isAiScanning;

  const handleLoadSample = (bill: SampleBill) => {
    onAudit(
      {
        billTitle: bill.title,
        facilityName: bill.facilityName,
        isEmergency: bill.isEmergency,
        facilityInNetwork: bill.facilityInNetwork,
        items: cloneSampleItems(bill),
      },
      { sourceNote: bill.sourceNote },
    );
  };

  const handleDownloadSampleCsv = () => {
    downloadTextFile(
      "billdoctor-sample-er-bill.csv",
      buildSampleCsv(),
      "text/csv;charset=utf-8",
    );
    setUploadFeedback({
      kind: "success",
      message:
        "Sample CSV downloaded. Drop it above or choose it to test the uploader.",
    });
  };

  const handleFile = async (file: File) => {
    setUploadFeedback(null);
    setPendingScan(null);

    const kind = getFileKind(file);
    if (!kind) {
      setUploadFeedback({
        kind: "error",
        message:
          "Unsupported file type. Upload a PDF, CSV, TSV, or TXT file, or use the Paste tab.",
      });
      return;
    }

    setIsReadingFile(true);

    try {
      if (kind === "csv" || kind === "tsv") {
        const text = await file.text();
        const startedAt = startTimer();
        const items = parseCsvBill(text);
        const latencyMs = elapsedMs(startedAt);

        if (items.length === 0) {
          setUploadFeedback({
            kind: "error",
            message:
              "No line items found in this CSV/TSV. Check that it has a header row with a CPT/code column and an amount, charge, or billed column.",
          });
          return;
        }

        onAudit(
          {
            billTitle: `Uploaded Bill — ${file.name}`,
            facilityName: "Uploaded Statement",
            isEmergency: false,
            facilityInNetwork: true,
            items,
          },
          {
            telemetry: {
              mode: "local",
              lineCount: items.length,
              latencyMs,
              tokensPerSec: null,
              model: kind === "tsv" ? "local TSV parser" : "local CSV parser",
              sourceLabel: kind.toUpperCase(),
            },
          },
        );
        return;
      }

      const extracted =
        kind === "pdf" ? await extractTextFromPdf(file) : await file.text();
      const rawText = extracted.trim();

      if (rawText.length === 0) {
        setUploadFeedback({
          kind: "error",
          message:
            kind === "pdf"
              ? "No selectable text found in this PDF. Scanned image PDFs need OCR first — paste the text into the Paste tab or upload a CSV/TSV export."
              : "This text file is empty. Add itemized lines with a CPT/HCPCS code and a dollar amount.",
        });
        return;
      }

      const sourceLabel = kind === "pdf" ? "PDF text" : "TXT upload";

      if (fireworksConnected) {
        setPendingScan({
          fileName: file.name,
          rawText,
          sourceLabel,
        });
        return;
      }

      // No API key connected: automatically fall back to the local regex parser.
      const startedAt = startTimer();
      const items = parseRawBillText(rawText);
      const latencyMs = elapsedMs(startedAt);

      if (items.length === 0) {
        setUploadFeedback({
          kind: "error",
          message:
            kind === "pdf"
              ? "No billable lines found in this PDF with the local parser. Scanned image PDFs need selectable text — paste the text into the Paste tab, or upload a CSV/TSV export instead."
              : "No line items found in this text file. Each service line needs a 5-character CPT/HCPCS code and a dollar amount like $1,250.00.",
        });
        return;
      }

      onAudit(
        {
          billTitle: `Uploaded Bill — ${file.name}`,
          facilityName: "Uploaded Statement",
          isEmergency: false,
          facilityInNetwork: true,
          items,
        },
        {
          telemetry: {
            mode: "local",
            lineCount: items.length,
            latencyMs,
            tokensPerSec: null,
            model: "local regex parser",
            sourceLabel,
          },
        },
      );
    } catch (error) {
      setUploadFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? `Could not read ${file.name}: ${error.message}`
            : `Could not read ${file.name}. Try a different file or paste the itemized text instead.`,
      });
    } finally {
      setIsReadingFile(false);
    }
  };

  const handlePendingAiScan = async () => {
    if (!pendingScan) {
      return;
    }
    if (!fireworksConnected) {
      setUploadFeedback({
        kind: "error",
        message:
          "Connect a Fireworks API key in the Fireworks AI Boost bar to use open-weight scanning.",
      });
      return;
    }

    setUploadFeedback(null);
    setIsAiScanning(true);

    try {
      const result = await extractBillWithFireworks(
        pendingScan.rawText,
        fireworksApiKey,
        fireworksModel,
      );

      if (result.items.length === 0) {
        setUploadFeedback({
          kind: "error",
          message:
            "Fireworks returned no billable lines from this file. Try the local parser or paste cleaner itemized text.",
        });
        return;
      }

      onAudit(
        {
          billTitle: `Uploaded Bill — ${pendingScan.fileName}`,
          facilityName: "Uploaded Statement",
          isEmergency: false,
          facilityInNetwork: true,
          items: result.items,
        },
        {
          telemetry: {
            mode: "fireworks",
            lineCount: result.items.length,
            latencyMs: result.latencyMs,
            tokensPerSec: result.tokensPerSec,
            model: result.model,
            sourceLabel: pendingScan.sourceLabel,
          },
        },
      );
    } catch (error) {
      setUploadFeedback({
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Fireworks scan failed. Try again or use the local parser.",
      });
    } finally {
      setIsAiScanning(false);
    }
  };

  const handlePendingLocalScan = () => {
    if (!pendingScan) {
      return;
    }

    setUploadFeedback(null);
    const startedAt = startTimer();
    const items = parseRawBillText(pendingScan.rawText);
    const latencyMs = elapsedMs(startedAt);

    if (items.length === 0) {
      setUploadFeedback({
        kind: "error",
        message:
          "The local regex parser found no billable lines in this file. Try Fireworks AI or paste cleaner itemized text.",
      });
      return;
    }

    onAudit(
      {
        billTitle: `Uploaded Bill — ${pendingScan.fileName}`,
        facilityName: "Uploaded Statement",
        isEmergency: false,
        facilityInNetwork: true,
        items,
      },
      {
        telemetry: {
          mode: "local",
          lineCount: items.length,
          latencyMs,
          tokensPerSec: null,
          model: "local regex parser",
          sourceLabel: pendingScan.sourceLabel,
        },
      },
    );
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) {
      void handleFile(file);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(true);
  };

  const handleFillExample = () => {
    setPasteText(MESSY_EXAMPLE);
    setPasteError(null);
  };

  const handleRunPasteAudit = () => {
    if (pasteText.trim().length === 0) {
      setPasteError(
        "Paste at least one itemized line, or load the messy example first.",
      );
      return;
    }

    const startedAt = startTimer();
    const items = parseRawBillText(pasteText);
    const latencyMs = elapsedMs(startedAt);

    if (items.length === 0) {
      setPasteError(
        "No line items found. Make sure each line has a 5-character CPT/HCPCS code (for example 99285 or G0463) and a dollar amount with two decimals (for example $1,250.00).",
      );
      return;
    }

    setPasteError(null);
    onAudit(
      {
        billTitle: "Pasted Itemized Bill",
        facilityName: "Pasted Statement",
        isEmergency,
        facilityInNetwork,
        items,
      },
      {
        telemetry: {
          mode: "local",
          lineCount: items.length,
          latencyMs,
          tokensPerSec: null,
          model: "local regex parser",
          sourceLabel: "Pasted text",
        },
      },
    );
  };

  const handlePasteAiScan = async () => {
    if (pasteText.trim().length === 0) {
      setPasteError(
        "Paste at least one itemized line, or load the messy example first.",
      );
      return;
    }
    if (!fireworksConnected) {
      setPasteError(
        "Connect a Fireworks API key in the Fireworks AI Boost bar to use open-weight scanning.",
      );
      return;
    }

    setPasteError(null);
    setIsAiScanning(true);

    try {
      const result = await extractBillWithFireworks(
        pasteText,
        fireworksApiKey,
        fireworksModel,
      );

      if (result.items.length === 0) {
        setPasteError(
          "Fireworks returned no billable lines. Check the pasted text or use the local parser.",
        );
        return;
      }

      onAudit(
        {
          billTitle: "Pasted Itemized Bill",
          facilityName: "Pasted Statement",
          isEmergency,
          facilityInNetwork,
          items: result.items,
        },
        {
          telemetry: {
            mode: "fireworks",
            lineCount: result.items.length,
            latencyMs: result.latencyMs,
            tokensPerSec: result.tokensPerSec,
            model: result.model,
            sourceLabel: "Pasted text",
          },
        },
      );
    } catch (error) {
      setPasteError(
        error instanceof Error
          ? error.message
          : "Fireworks scan failed. Try again or use the local parser.",
      );
    } finally {
      setIsAiScanning(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 pt-9 sm:px-6 sm:pt-12 lg:px-8">
      {/* Editorial hero */}
      <section className="max-w-4xl">
        <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-stamp">
          <span className="h-px w-8 bg-stamp" aria-hidden="true" />
          The Red-Pen Ledger
        </p>
        <h1 className="mt-5 font-serif text-[2.65rem] leading-[0.96] tracking-[-0.04em] text-ink sm:text-6xl lg:text-[4.75rem]">
          Find the overcharges hiding in your hospital bill.
        </h1>
        <p className="mt-6 max-w-3xl text-base leading-7 text-ink-muted sm:text-lg sm:leading-8">
          Drop in an itemized bill and BillDoctor checks every line for
          duplicates, unbundling, upcoding, No Surprises Act violations, and
          extreme markups against illustrative CMS Medicare benchmarks — without
          your data leaving this browser.
        </p>
      </section>

      {/* Three-step visual strip */}
      <ol className="mt-10 grid gap-3 md:grid-cols-3">
        {STEPS.map((step, index) => (
          <li
            key={step.title}
            className="rounded-xl border border-rule bg-card/75 p-4 shadow-[0_1px_0_rgba(20,25,24,0.03)] sm:p-5"
          >
            <div className="flex items-start gap-3">
              <span className="mono-tabular flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-stamp/25 bg-stamp-soft text-sm font-semibold text-stamp">
                {index + 1}
              </span>
              <div>
                <h2 className="font-serif text-lg font-medium leading-tight text-ink">
                  {step.title}
                </h2>
                <p className="mt-1.5 text-sm leading-6 text-ink-muted">
                  {step.body}
                </p>
              </div>
            </div>
          </li>
        ))}
      </ol>

      {/* Intake panel */}
      <section className="mt-10 overflow-hidden rounded-2xl border border-rule bg-card shadow-[0_24px_60px_-38px_rgba(20,25,24,0.45)]">
        <div className="border-b border-rule bg-paper/70 p-2.5 sm:p-3">
          <div
            role="tablist"
            aria-label="Bill intake methods"
            className="grid gap-1.5 sm:grid-cols-3"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`intake-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`intake-panel-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  className={`group flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-stamp/40 focus-visible:ring-offset-2 focus-visible:ring-offset-paper ${
                    isActive
                      ? "border-ink bg-ink text-white shadow-sm"
                      : "border-transparent bg-transparent text-ink hover:border-rule hover:bg-card"
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                      isActive
                        ? "border-white/20 bg-white/10 text-white"
                        : "border-rule bg-card text-stamp group-hover:border-stamp/30"
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span
                      className={`block whitespace-nowrap text-[13px] font-semibold leading-tight ${
                        isActive ? "text-white" : "text-ink"
                      }`}
                    >
                      {tab.label}
                    </span>
                    <span
                      className={`mt-0.5 block whitespace-nowrap text-[10.5px] leading-tight ${
                        isActive ? "text-white/70" : "text-ink-muted"
                      }`}
                    >
                      {tab.hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 sm:p-6 lg:p-8">
          {/* a) Sample bills */}
          {activeTab === "samples" ? (
            <div
              id="intake-panel-samples"
              role="tabpanel"
              aria-labelledby="intake-tab-samples"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <h2 className="font-serif text-2xl font-medium tracking-[-0.02em] text-ink sm:text-3xl">
                    Start with a realistic bill
                  </h2>
                  <p className="mt-1.5 max-w-2xl text-sm leading-6 text-ink-muted">
                    Three fictional statements built to exercise every audit
                    rule. Click any receipt to open the full red-pen ledger.
                  </p>
                </div>
                <span className="mono-tabular shrink-0 text-[11px] uppercase tracking-[0.16em] text-ink-muted">
                  No sign-up · instant load
                </span>
              </div>

              <div className="mt-6 grid gap-4 lg:grid-cols-3">
                {SAMPLE_BILLS.map((bill, index) => {
                  const Icon = SAMPLE_ICONS[index] ?? ReceiptText;
                  const flaggedFindingCount =
                    SAMPLE_PREVIEWS[index]?.flaggedFindingCount ?? 0;
                  return (
                    <button
                      key={bill.id}
                      type="button"
                      onClick={() => handleLoadSample(bill)}
                      className="group flex h-full flex-col rounded-2xl border border-rule bg-paper/45 p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-stamp/45 hover:bg-card hover:shadow-[0_16px_32px_-24px_rgba(20,25,24,0.6)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stamp/40"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-dashed border-rule pb-2.5">
                        <span className="mono-tabular text-[10.5px] font-medium uppercase tracking-[0.18em] text-stamp">
                          Sample {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="rounded-full border border-rule bg-card px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-ink-muted">
                          {bill.isEmergency ? "Emergency" : "Outpatient"}
                        </span>
                      </div>

                      <div className="mt-3 flex items-start gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rule bg-card text-ink">
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="font-serif text-lg font-medium leading-tight tracking-[-0.015em] text-ink">
                            {bill.title}
                          </h3>
                          <p className="mt-1 flex items-start gap-1.5 text-[11px] leading-4 text-ink-muted">
                            <Building2
                              className="mt-0.5 h-3 w-3 shrink-0"
                              aria-hidden="true"
                            />
                            {bill.facilityName}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3 flex items-end justify-between gap-3">
                        <div>
                          <p className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                            Total billed
                          </p>
                          <p className="mono-tabular mt-0.5 text-[1.7rem] font-bold leading-none tracking-tight text-ink">
                            {formatCents(sumBilledCents(bill.items))}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-full border border-stamp/25 bg-stamp-soft px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-stamp">
                            <Flag className="h-3 w-3" aria-hidden="true" />
                            {flaggedFindingCount} flag
                            {flaggedFindingCount === 1 ? "" : "s"}
                          </span>
                          <span className="mono-tabular text-[10.5px] text-ink-muted">
                            {bill.items.length} lines
                          </span>
                        </div>
                      </div>

                      <p className="mt-3 line-clamp-2 text-[13px] leading-5 text-ink-muted">
                        {bill.patientScenario}
                      </p>

                      <p className="mt-2.5 line-clamp-2 border-t border-dashed border-rule/80 pt-2.5 text-[10.5px] leading-4 text-ink-muted">
                        <span className="font-semibold uppercase tracking-[0.1em]">
                          Source
                        </span>{" "}
                        {bill.sourceNote}
                      </p>

                      <div className="mt-auto flex items-center justify-between border-t border-rule pt-3 text-xs font-semibold text-stamp">
                        <span>Open audit ledger</span>
                        <ArrowRight
                          className="h-3.5 w-3.5 transition group-hover:translate-x-0.5"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="mt-5 text-xs leading-5 text-ink-muted">
                Sample facilities, patients, and charges are fictional. Dollar
                comparisons use illustrative CY 2025 CMS Medicare reference
                benchmarks.
              </p>
            </div>
          ) : null}

          {/* b) Upload real file */}
          {activeTab === "upload" ? (
            <div
              id="intake-panel-upload"
              role="tabpanel"
              aria-labelledby="intake-tab-upload"
              className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]"
            >
              <div>
                <div
                  onDragEnter={handleDragOver}
                  onDragOver={handleDragOver}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  className={`flex min-h-[19rem] flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-8 text-center transition sm:px-8 ${
                    isDragging
                      ? "border-stamp bg-stamp-soft/70"
                      : "border-rule bg-paper/40 hover:border-stamp/40"
                  }`}
                >
                  <span
                    className={`flex h-14 w-14 items-center justify-center rounded-2xl border transition ${
                      isDragging
                        ? "border-stamp/30 bg-card text-stamp"
                        : "border-rule bg-card text-ink-muted"
                    }`}
                  >
                    {isBusy ? (
                      <LoaderCircle
                        className="h-6 w-6 animate-spin text-stamp"
                        aria-hidden="true"
                      />
                    ) : (
                      <UploadCloud className="h-6 w-6" aria-hidden="true" />
                    )}
                  </span>

                  <h2 className="mt-4 font-serif text-2xl font-medium tracking-[-0.02em] text-ink sm:text-3xl">
                    {isDragging
                      ? "Drop the bill right here"
                      : "Drop your itemized bill here"}
                  </h2>
                  <p className="mt-2 max-w-md text-sm leading-6 text-ink-muted">
                    PDF with selectable text, CSV, TSV, or TXT. Parsing happens
                    entirely in this browser tab — nothing is uploaded.
                  </p>

                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isBusy}
                      className="inline-flex items-center gap-2 rounded-lg border border-ink bg-ink px-4 py-2.5 text-sm font-semibold text-card transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isBusy ? (
                        <LoaderCircle
                          className="h-4 w-4 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <FolderOpen className="h-4 w-4" aria-hidden="true" />
                      )}
                      {isReadingFile
                        ? "Reading bill…"
                        : isAiScanning
                          ? "Scanning…"
                          : "Choose file"}
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadSampleCsv}
                      disabled={isBusy}
                      className="inline-flex items-center gap-2 rounded-lg border border-rule bg-card px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Download sample CSV
                    </button>
                  </div>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.csv,.tsv,.txt,application/pdf,text/csv,text/tab-separated-values,text/plain"
                    className="sr-only"
                    aria-label="Upload itemized bill file"
                    onChange={handleFileInputChange}
                  />

                  <p className="mt-3 text-xs text-ink-muted">
                    or drag and drop a file from your computer
                  </p>
                </div>

                {pendingScan ? (
                  <div className="mt-4 rounded-xl border border-stamp/25 bg-stamp-soft/45 p-4">
                    <div className="flex items-start gap-2.5">
                      <Sparkles
                        className="mt-0.5 h-4 w-4 shrink-0 text-stamp"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="text-sm font-semibold text-ink">
                          Ready to scan {pendingScan.fileName}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-ink-muted">
                          {pendingScan.rawText.length.toLocaleString("en-US")}{" "}
                          characters extracted locally.{" "}
                          {fireworksConnected
                            ? `Fireworks Open-Weight is connected (${shortModelName(fireworksModel)}). Use AI for messy OCR/layout, or fall back to the deterministic regex parser.`
                            : "No Fireworks key is connected, so use the local regex parser."}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {fireworksConnected ? (
                        <button
                          type="button"
                          onClick={() => void handlePendingAiScan()}
                          disabled={isBusy}
                          className="inline-flex items-center gap-2 rounded-lg border border-stamp bg-stamp px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-stamp/90 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isAiScanning ? (
                            <LoaderCircle
                              className="h-4 w-4 animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Sparkles className="h-4 w-4" aria-hidden="true" />
                          )}
                          {isAiScanning
                            ? "Scanning with Fireworks…"
                            : "Scan with Fireworks AI (Open-Weight)"}
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={handlePendingLocalScan}
                        disabled={isBusy}
                        className="inline-flex items-center gap-2 rounded-lg border border-ink bg-card px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-paper disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <ScanSearch className="h-4 w-4" aria-hidden="true" />
                        Use local parser
                      </button>
                    </div>
                  </div>
                ) : null}

                {uploadFeedback ? (
                  <div
                    role={uploadFeedback.kind === "error" ? "alert" : "status"}
                    className={`mt-4 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm leading-6 ${
                      uploadFeedback.kind === "error"
                        ? "border-stamp/25 bg-stamp-soft text-stamp"
                        : "border-verified/25 bg-verified-soft text-verified"
                    }`}
                  >
                    {uploadFeedback.kind === "error" ? (
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <Check
                        className="mt-0.5 h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <p>{uploadFeedback.message}</p>
                  </div>
                ) : null}
              </div>

              <aside className="rounded-xl border border-rule bg-paper/50 p-5">
                <h3 className="font-serif text-xl font-medium text-ink">
                  What works best
                </h3>
                <ul className="mt-3 space-y-3 text-sm leading-6 text-ink-muted">
                  <li className="flex gap-2.5">
                    <FileText
                      className="mt-0.5 h-4 w-4 shrink-0 text-stamp"
                      aria-hidden="true"
                    />
                    <span>
                      <strong className="font-semibold text-ink">PDF:</strong>{" "}
                      selectable text, not a scanned photo. Scanned bills need
                      OCR before upload.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <ReceiptText
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber"
                      aria-hidden="true"
                    />
                    <span>
                      <strong className="font-semibold text-ink">
                        CSV / TSV:
                      </strong>{" "}
                      a header row with date, CPT/code, modifier, description,
                      quantity, and amount.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <ClipboardPaste
                      className="mt-0.5 h-4 w-4 shrink-0 text-verified"
                      aria-hidden="true"
                    />
                    <span>
                      <strong className="font-semibold text-ink">TXT:</strong>{" "}
                      one service per line with a CPT/HCPCS code and a dollar
                      amount like <span className="mono-tabular">$1,250.00</span>.
                    </span>
                  </li>
                </ul>

                <div className="mt-5 flex items-start gap-2 rounded-lg border border-verified/20 bg-verified-soft p-3 text-xs leading-5 text-verified">
                  <LockKeyhole
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <p>
                    Files stay on this device. The PDF reader and parsers run
                    locally in your browser.
                  </p>
                </div>
              </aside>
            </div>
          ) : null}

          {/* c) Paste itemized bill text */}
          {activeTab === "paste" ? (
            <div
              id="intake-panel-paste"
              role="tabpanel"
              aria-labelledby="intake-tab-paste"
              className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label
                    htmlFor="paste-bill-text"
                    className="font-serif text-2xl font-medium tracking-[-0.02em] text-ink"
                  >
                    Paste the itemized lines
                  </label>
                  <button
                    type="button"
                    onClick={handleFillExample}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-stamp/25 bg-stamp-soft px-3 py-1.5 text-xs font-semibold text-stamp transition hover:border-stamp/45 hover:bg-stamp-soft/70"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    Fill messy example
                  </button>
                </div>

                <textarea
                  id="paste-bill-text"
                  value={pasteText}
                  onChange={(event) => {
                    setPasteText(event.target.value);
                    if (pasteError) {
                      setPasteError(null);
                    }
                  }}
                  rows={11}
                  spellCheck={false}
                  placeholder={`03/14/2025  99285  Emergency department visit, level 5  $1,850.00
2025-03-14  70450  CT head without contrast  $1,650.00
2025-03-14  G0463  Hospital outpatient clinic visit - facility fee  $520.00`}
                  className="mt-3 w-full resize-y rounded-xl border border-rule bg-paper/35 px-4 py-3 font-mono text-[12.5px] leading-6 text-ink placeholder:text-ink-muted/60 focus:border-stamp/50 focus:bg-card focus:outline-none focus:ring-2 focus:ring-stamp/15"
                />

                {pasteError ? (
                  <div
                    role="alert"
                    className="mt-3 flex items-start gap-2.5 rounded-xl border border-stamp/25 bg-stamp-soft px-4 py-3 text-sm leading-6 text-stamp"
                  >
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <p>{pasteError}</p>
                  </div>
                ) : null}

                <div className="mt-5 rounded-xl border border-rule bg-paper/50 p-4">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert
                      className="mt-0.5 h-4 w-4 shrink-0 text-stamp"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                        No Surprises Act context
                      </p>
                      <p className="mt-0.5 text-xs leading-5 text-ink-muted">
                        Used for out-of-network lines flagged as emergency or
                        ancillary care at an in-network facility.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink">
                      <input
                        type="checkbox"
                        checked={isEmergency}
                        onChange={(event) =>
                          setIsEmergency(event.target.checked)
                        }
                        className="h-4 w-4 rounded border-rule accent-stamp"
                      />
                      Emergency visit
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink">
                      <input
                        type="checkbox"
                        checked={facilityInNetwork}
                        onChange={(event) =>
                          setFacilityInNetwork(event.target.checked)
                        }
                        className="h-4 w-4 rounded border-rule accent-stamp"
                      />
                      Facility in-network
                    </label>
                  </div>
                </div>

                <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                    <p className="max-w-xl text-xs leading-5 text-ink-muted">
                      Each parsed line needs a 5-character CPT/HCPCS code and a
                      dollar amount. Dates are optional but improve duplicate
                      detection.
                    </p>
                    {fireworksConnected ? (
                      <p className="mt-1 max-w-xl text-[11px] leading-5 text-ink-muted">
                        Fireworks connected ({shortModelName(fireworksModel)}):
                        use the open-weight scan for messy OCR/layout, or keep
                        the deterministic local parser as a fallback.
                      </p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-2">
                    {fireworksConnected ? (
                      <button
                        type="button"
                        onClick={() => void handlePasteAiScan()}
                        disabled={isAiScanning}
                        className="inline-flex items-center justify-center gap-2 rounded-lg border border-stamp bg-stamp px-5 py-3 text-sm font-semibold text-white shadow-[0_10px_24px_-16px_rgba(200,55,45,0.9)] transition hover:bg-stamp/90 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isAiScanning ? (
                          <LoaderCircle
                            className="h-4 w-4 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                        )}
                        {isAiScanning
                          ? "Scanning with Fireworks…"
                          : "Scan with Fireworks AI (Open-Weight)"}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={handleRunPasteAudit}
                      disabled={isAiScanning}
                      className={`inline-flex items-center justify-center gap-2 rounded-lg border px-5 py-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${
                        fireworksConnected
                          ? "border-ink bg-card text-ink hover:bg-paper"
                          : "border-stamp bg-stamp text-white shadow-[0_10px_24px_-16px_rgba(200,55,45,0.9)] hover:bg-stamp/90"
                      }`}
                    >
                      <ScanSearch className="h-4 w-4" aria-hidden="true" />
                      {fireworksConnected ? "Run Local Audit" : "Run Audit"}
                    </button>
                  </div>
                </div>
              </div>

              <aside className="rounded-xl border border-rule bg-paper/50 p-5">
                <h3 className="font-serif text-xl font-medium text-ink">
                  Messy is okay
                </h3>
                <p className="mt-2 text-sm leading-6 text-ink-muted">
                  Paste straight from a PDF or type lines by hand. The parser
                  looks for a CPT/HCPCS code and a two-decimal dollar amount on
                  each line, then lifts the date and description around them.
                </p>

                <div className="mt-4 rounded-lg border border-rule bg-card p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
                    Example line
                  </p>
                  <p className="mono-tabular mt-2 text-[11.5px] leading-5 text-ink">
                    03/14/2025 99285 ED visit, level 5 $1,850.00
                  </p>
                </div>

                <ul className="mt-4 space-y-2 text-xs leading-5 text-ink-muted">
                  <li>· Dates can be YYYY-MM-DD or MM/DD/YYYY.</li>
                  <li>· Dollar signs and thousands commas are optional.</li>
                  <li>· Summary rows like “Total” are skipped.</li>
                  <li>· Lines without a code and amount are ignored.</li>
                </ul>
              </aside>
            </div>
          ) : null}
        </div>
      </section>

      <p className="mt-7 flex items-center justify-center gap-2 text-center text-xs leading-5 text-ink-muted">
        <LockKeyhole
          className="h-3.5 w-3.5 shrink-0 text-verified"
          aria-hidden="true"
        />
        No accounts, no uploads, no server-side storage. Everything runs in your
        browser.
      </p>
    </div>
  );
}
