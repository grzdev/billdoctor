import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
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
  type ParsedBillResult,
  type ParsedUnrecognizedLine,
} from "../lib/parsers";
import type {
  BillLineItem,
  ImportExclusion,
  SampleBill,
} from "../types/bill";
import { ImportReviewPanel } from "./ImportReviewPanel";

export interface AuditLaunchOptions {
  telemetry?: ScanTelemetry;
  sourceNote?: string;
}

interface IntakeDeskProps {
  onAudit: (input: AuditBillInput, options?: AuditLaunchOptions) => void;
  fireworksApiKey: string;
  fireworksModel: string;
  compact?: boolean;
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

interface ImportReviewState {
  sourceLabel: string;
  billTitle: string;
  facilityName: string;
  result: ParsedBillResult;
  includedIds: Set<string>;
  dismissedUnrecognized: ParsedUnrecognizedLine[];
  isAiExtraction: boolean;
  telemetry?: ScanTelemetry;
  sourceNote?: string;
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
  shortLabel: string;
  hint: string;
  icon: typeof ReceiptText;
}> = [
  {
    id: "samples",
    label: "Sample Bills",
    shortLabel: "Samples",
    hint: "1-click instant load",
    icon: ReceiptText,
  },
  {
    id: "upload",
    label: "Upload Real File",
    shortLabel: "Upload",
    hint: "PDF · CSV · TSV · TXT",
    icon: UploadCloud,
  },
  {
    id: "paste",
    label: "Paste Itemized Bill",
    shortLabel: "Paste",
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
  compact = false,
}: IntakeDeskProps) {
  const [activeTab, setActiveTab] = useState<IntakeTab>("samples");
  const fireworksConnected = fireworksApiKey.trim().length > 0;

  // Upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [isAiScanning, setIsAiScanning] = useState(false);
  const [pendingScan, setPendingScan] = useState<PendingScan | null>(null);
  const [importReview, setImportReview] = useState<ImportReviewState | null>(
    null,
  );
  const [aiConsent, setAiConsent] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState<UploadFeedback | null>(
    null,
  );

  // Paste state
  const [pasteText, setPasteText] = useState("");
  const [isEmergency, setIsEmergency] = useState(false);
  const [facilityInNetwork, setFacilityInNetwork] = useState(true);
  const [pasteError, setPasteError] = useState<string | null>(null);

  const isBusy = isReadingFile || isAiScanning;

  const hasAnyParsedContent = (result: ParsedBillResult): boolean =>
    result.items.length > 0 ||
    result.credits.length > 0 ||
    result.unrecognizedLines.length > 0;

  const startImportReview = (
    result: ParsedBillResult,
    meta: {
      sourceLabel: string;
      billTitle: string;
      facilityName: string;
      isAiExtraction?: boolean;
      telemetry?: ScanTelemetry;
      sourceNote?: string;
    },
  ): boolean => {
    if (!hasAnyParsedContent(result)) {
      return false;
    }
    setImportReview({
      ...meta,
      isAiExtraction: meta.isAiExtraction ?? false,
      result,
      includedIds: new Set(result.items.map((item) => item.id)),
      dismissedUnrecognized: [],
    });
    setPendingScan(null);
    setUploadFeedback(null);
    setPasteError(null);
    setAiConsent(false);
    return true;
  };

  const handleRunReviewAudit = () => {
    if (!importReview) {
      return;
    }

    const selectedItems = importReview.result.items.filter((item) =>
      importReview.includedIds.has(item.id),
    );
    if (selectedItems.length === 0) {
      return;
    }

    const warnings: string[] = [];
    const exclusions: ImportExclusion[] = [];
    const excludedItems = importReview.result.items.filter(
      (item) => !importReview.includedIds.has(item.id),
    );
    if (excludedItems.length > 0) {
      const excludedTotal = excludedItems.reduce(
        (total, item) => total + item.billedCents,
        0,
      );
      warnings.push(
        `Excluded ${excludedItems.length} recognized charge${excludedItems.length === 1 ? "" : "s"} totaling ${formatCents(excludedTotal)} during Import Review.`,
      );
      for (const item of excludedItems) {
        exclusions.push({
          kind: "excluded-charge",
          description: `${item.cptCode} ${item.description}`,
          amountCents: item.billedCents,
          reason: "Excluded during Import Review",
        });
      }
    }
    if (importReview.result.credits.length > 0) {
      const creditsTotal = importReview.result.credits.reduce(
        (total, credit) => total + credit.amountCents,
        0,
      );
      warnings.push(
        `Excluded ${importReview.result.credits.length} credit/adjustment line${importReview.result.credits.length === 1 ? "" : "s"} totaling ${formatCents(creditsTotal)}; credits are never counted as positive charges.`,
      );
      for (const credit of importReview.result.credits) {
        exclusions.push({
          kind: "credit",
          description: credit.description,
          amountCents: credit.amountCents,
          reason: "Credit/adjustment kept separate from charges",
        });
      }
    }
    if (importReview.result.unrecognizedLines.length > 0) {
      const unrecognizedTotal = importReview.result.unrecognizedLines.reduce(
        (total, line) => total + line.amountCents,
        0,
      );
      warnings.push(
        `Excluded ${importReview.result.unrecognizedLines.length} unrecognized line${importReview.result.unrecognizedLines.length === 1 ? "" : "s"} without a CPT/HCPCS code totaling ${formatCents(unrecognizedTotal)}; fix and add them manually if they are valid charges.`,
      );
      for (const line of importReview.result.unrecognizedLines) {
        exclusions.push({
          kind: "unrecognized",
          description: line.description,
          amountCents: line.amountCents,
          reason: line.reason,
        });
      }
    }
    if (importReview.dismissedUnrecognized.length > 0) {
      const dismissedTotal = importReview.dismissedUnrecognized.reduce(
        (total, line) => total + line.amountCents,
        0,
      );
      const dismissedList = importReview.dismissedUnrecognized
        .map((line) => `"${line.description}" ${formatCents(line.amountCents)}`)
        .join(", ");
      warnings.push(
        `Dismissed ${importReview.dismissedUnrecognized.length} unrecognized line${importReview.dismissedUnrecognized.length === 1 ? "" : "s"} totaling ${formatCents(dismissedTotal)} during Import Review (${dismissedList}); kept in the exclusion history and never counted as charges.`,
      );
      for (const line of importReview.dismissedUnrecognized) {
        exclusions.push({
          kind: "dismissed-unrecognized",
          description: line.description,
          amountCents: line.amountCents,
          reason: "Dismissed during Import Review — kept in exclusion history",
        });
      }
    }
    if (importReview.isAiExtraction) {
      warnings.push(
        "AI-extracted charges require verification against the complete itemized statement. Fireworks extraction may omit credits, adjustments, or other lines.",
      );
    }

    const isPartialImport =
      warnings.length > 0 ||
      importReview.isAiExtraction ||
      excludedItems.length > 0 ||
      importReview.dismissedUnrecognized.length > 0;

    onAudit(
      {
        billTitle: importReview.billTitle,
        facilityName: importReview.facilityName,
        isEmergency,
        facilityInNetwork,
        items: selectedItems,
        importWarnings: warnings,
        importExclusions: exclusions,
        totalBasis: isPartialImport
          ? "reviewed-subtotal"
          : "complete-statement",
      },
      {
        telemetry: importReview.telemetry,
        sourceNote: importReview.sourceNote,
      },
    );
  };

  const handleToggleReviewItem = (itemId: string) => {
    setImportReview((current) => {
      if (!current) {
        return current;
      }
      const next = new Set(current.includedIds);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return { ...current, includedIds: next };
    });
  };

  const handleDismissUnrecognized = (lineId: string) => {
    setImportReview((current) => {
      if (!current) {
        return current;
      }
      const dismissed = current.result.unrecognizedLines.find(
        (line) => line.id === lineId,
      );
      return {
        ...current,
        dismissedUnrecognized: dismissed
          ? [...current.dismissedUnrecognized, dismissed]
          : current.dismissedUnrecognized,
        result: {
          ...current.result,
          unrecognizedLines: current.result.unrecognizedLines.filter(
            (line) => line.id !== lineId,
          ),
        },
      };
    });
  };

  const handleFixUnrecognized = (
    line: ParsedUnrecognizedLine,
    fixed: {
      cptCode: string;
      description: string;
      billedCents: number;
      serviceDate: string;
    },
  ) => {
    setImportReview((current) => {
      if (!current) {
        return current;
      }
      const newItem: BillLineItem = {
        id: `review-fix-${current.result.items.length + 1}`,
        serviceDate: fixed.serviceDate,
        cptCode: fixed.cptCode,
        modifiers: [],
        description: fixed.description,
        quantity: 1,
        billedCents: fixed.billedCents,
      };
      return {
        ...current,
        result: {
          ...current.result,
          items: [...current.result.items, newItem],
          unrecognizedLines: current.result.unrecognizedLines.filter(
            (entry) => entry.id !== line.id,
          ),
        },
        includedIds: new Set([...current.includedIds, newItem.id]),
      };
    });
  };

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
    setAiConsent(false);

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
        const parsed = parseCsvBill(text);
        const latencyMs = elapsedMs(startedAt);

        if (!hasAnyParsedContent(parsed)) {
          setUploadFeedback({
            kind: "error",
            message:
              "No line items found in this CSV/TSV. Check that it has a header row with a CPT/code column and an amount, charge, or billed column.",
          });
          return;
        }

        startImportReview(parsed, {
          sourceLabel: kind.toUpperCase(),
          billTitle: `Uploaded Bill — ${file.name}`,
          facilityName: "Uploaded Statement",
          telemetry: {
            mode: "local",
            lineCount: parsed.items.length,
            latencyMs,
            tokensPerSec: null,
            model: kind === "tsv" ? "local TSV parser" : "local CSV parser",
            sourceLabel: kind.toUpperCase(),
          },
        });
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
      const parsed = parseRawBillText(rawText);
      const latencyMs = elapsedMs(startedAt);

      if (!hasAnyParsedContent(parsed)) {
        setUploadFeedback({
          kind: "error",
          message:
            kind === "pdf"
              ? "No billable lines found in this PDF with the local parser. Scanned image PDFs need selectable text — paste the text into the Paste tab, or upload a CSV/TSV export instead."
              : "No line items found in this text file. Each service line needs a 5-character CPT/HCPCS code and a dollar amount like $1,250.00.",
        });
        return;
      }

      startImportReview(parsed, {
        sourceLabel,
        billTitle: `Uploaded Bill — ${file.name}`,
        facilityName: "Uploaded Statement",
        telemetry: {
          mode: "local",
          lineCount: parsed.items.length,
          latencyMs,
          tokensPerSec: null,
          model: "local regex parser",
          sourceLabel,
        },
      });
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
    if (!aiConsent) {
      setUploadFeedback({
        kind: "error",
        message:
          "Check the consent box to allow sending this extracted bill text to Fireworks AI.",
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

      startImportReview(
        { items: result.items, credits: [], unrecognizedLines: [] },
        {
          sourceLabel: pendingScan.sourceLabel,
          billTitle: `Uploaded Bill — ${pendingScan.fileName}`,
          facilityName: "Uploaded Statement",
          isAiExtraction: true,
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
    const parsed = parseRawBillText(pendingScan.rawText);
    const latencyMs = elapsedMs(startedAt);

    if (!hasAnyParsedContent(parsed)) {
      setUploadFeedback({
        kind: "error",
        message:
          "The local regex parser found no billable lines in this file. Try Fireworks AI or paste cleaner itemized text.",
      });
      return;
    }

    startImportReview(parsed, {
      sourceLabel: pendingScan.sourceLabel,
      billTitle: `Uploaded Bill — ${pendingScan.fileName}`,
      facilityName: "Uploaded Statement",
      telemetry: {
        mode: "local",
        lineCount: parsed.items.length,
        latencyMs,
        tokensPerSec: null,
        model: "local regex parser",
        sourceLabel: pendingScan.sourceLabel,
      },
    });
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
    setAiConsent(false);
  };

  const handleRunPasteAudit = () => {
    if (pasteText.trim().length === 0) {
      setPasteError(
        "Paste at least one itemized line, or load the messy example first.",
      );
      return;
    }

    const startedAt = startTimer();
    const parsed = parseRawBillText(pasteText);
    const latencyMs = elapsedMs(startedAt);

    if (!hasAnyParsedContent(parsed)) {
      setPasteError(
        "No line items found. Make sure each line has a 5-character CPT/HCPCS code (for example 99285 or G0463) and a dollar amount with two decimals (for example $1,250.00).",
      );
      return;
    }

    startImportReview(parsed, {
      sourceLabel: "Pasted text",
      billTitle: "Pasted Itemized Bill",
      facilityName: "Pasted Statement",
      telemetry: {
        mode: "local",
        lineCount: parsed.items.length,
        latencyMs,
        tokensPerSec: null,
        model: "local regex parser",
        sourceLabel: "Pasted text",
      },
    });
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
    if (!aiConsent) {
      setPasteError(
        "Check the consent box before sending bill text to Fireworks AI.",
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

      startImportReview(
        { items: result.items, credits: [], unrecognizedLines: [] },
        {
          sourceLabel: "Pasted text",
          billTitle: "Pasted Itemized Bill",
          facilityName: "Pasted Statement",
          isAiExtraction: true,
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

  const nsaContextPanel = (
    <div className="rounded-xl border border-rule bg-paper/50 p-4">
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
            Applied to out-of-network lines flagged as emergency or ancillary
            care at an in-network facility.
          </p>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink">
          <input
            type="checkbox"
            checked={isEmergency}
            onChange={(event) => setIsEmergency(event.target.checked)}
            className="h-4 w-4 rounded border-rule accent-stamp"
          />
          Emergency visit
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink">
          <input
            type="checkbox"
            checked={facilityInNetwork}
            onChange={(event) => setFacilityInNetwork(event.target.checked)}
            className="h-4 w-4 rounded border-rule accent-stamp"
          />
          Facility in-network
        </label>
      </div>
    </div>
  );

  return (
    <div
      className={
        compact
          ? ""
          : "mx-auto max-w-7xl px-4 pb-14 pt-4 sm:px-6 sm:pt-6 lg:px-8"
      }
    >
      {!compact ? (
        <>
          {/* Editorial hero */}
          <section className="max-w-4xl">
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-stamp">
              <span className="h-px w-8 bg-stamp" aria-hidden="true" />
              The Red-Pen Ledger
            </p>
            <h1 className="mt-2 font-serif text-[2.2rem] leading-[1.12] tracking-[-0.04em] text-ink sm:text-[2.6rem] sm:leading-[1.12] lg:text-[2.95rem] xl:text-[3.05rem]">
              Find the overcharges hiding in your hospital bill.
            </h1>
            <button
              type="button"
              onClick={() => {
                const erBill = SAMPLE_BILLS[0];
                if (erBill) {
                  handleLoadSample(erBill);
                }
              }}
              className="mt-2 inline-flex items-center gap-2 rounded-lg border border-stamp bg-stamp px-3 py-1.5 text-xs font-semibold text-white shadow-[0_10px_24px_-16px_rgba(200,55,45,0.9)] transition hover:bg-stamp/90"
            >
              <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
              Try the $9,480 ER Bill
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <p className="mt-2 max-w-3xl text-sm leading-5 text-ink-muted sm:text-[14.5px] sm:leading-5">
              Drop in an itemized bill and BillDoctor checks every line for
              duplicates, unbundling, upcoding, No Surprises Act violations, and
              extreme markups against illustrative CMS Medicare benchmarks —
              without your data leaving this browser.
            </p>
          </section>

          {/* Compact 1-row workflow pill strip */}
          <ol
            aria-label="How BillDoctor works"
            className="mt-2.5 flex flex-wrap items-center gap-1.5"
          >
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex items-center gap-1.5">
                <span
                  title={step.body}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-card/80 px-2.5 py-1.5 text-[11px] font-medium text-ink shadow-[0_1px_0_rgba(20,25,24,0.03)] sm:px-3 sm:text-xs"
                >
                  <span className="mono-tabular flex h-4 w-4 items-center justify-center rounded-full bg-stamp-soft text-[9px] font-semibold text-stamp">
                    {index + 1}
                  </span>
                  {step.title}
                </span>
                {index < STEPS.length - 1 ? (
                  <span
                    className="text-xs text-ink-muted/60"
                    aria-hidden="true"
                  >
                    →
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
        </>
      ) : null}

      {/* Import Review step (shown before auditing parsed files/text) */}
      {importReview ? (
        <div
          className={
            compact
              ? "rounded-xl border border-rule bg-card p-4 sm:p-5"
              : "mt-3 rounded-2xl border border-rule bg-card p-4 shadow-[0_24px_60px_-38px_rgba(20,25,24,0.45)] sm:p-5 lg:p-6"
          }
        >
          <ImportReviewPanel
            sourceLabel={importReview.sourceLabel}
            result={importReview.result}
            includedIds={importReview.includedIds}
            onToggleItem={handleToggleReviewItem}
            onDismissUnrecognized={handleDismissUnrecognized}
            onFixUnrecognized={handleFixUnrecognized}
            onRunAudit={handleRunReviewAudit}
            onBack={() => {
              setImportReview(null);
              setAiConsent(false);
            }}
            contextControls={nsaContextPanel}
            isAiExtraction={importReview.isAiExtraction}
            dismissedCount={importReview.dismissedUnrecognized.length}
          />
        </div>
      ) : (
      /* Intake panel */
      <section
        className={
          compact
            ? "overflow-hidden rounded-xl border border-rule bg-card"
            : "mt-2.5 overflow-hidden rounded-2xl border border-rule bg-card shadow-[0_24px_60px_-38px_rgba(20,25,24,0.45)]"
        }
      >
        <div className="border-b border-rule bg-paper/55 px-2.5 py-2 sm:px-3">
          <div
            role="tablist"
            aria-label="Bill intake methods"
            className="grid grid-cols-3 gap-1 rounded-lg border border-rule bg-paper/80 p-1"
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
                  title={tab.hint}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-2 text-xs font-semibold outline-none focus-visible:ring-2 focus-visible:ring-stamp/40 sm:gap-2 sm:px-2.5 sm:text-[13px] ${
                    isActive
                      ? "border-rule bg-card text-ink shadow-sm"
                      : "border-transparent bg-transparent text-ink-muted hover:bg-card/55 hover:text-ink"
                  }`}
                >
                  <Icon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      isActive ? "text-stamp" : "text-ink-muted"
                    }`}
                    aria-hidden="true"
                  />
                  <span className="whitespace-nowrap">
                    <span className="sm:hidden">{tab.shortLabel}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 sm:p-5 lg:px-6 lg:py-5">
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

              <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-3">
                {SAMPLE_BILLS.map((bill, index) => {
                  const Icon = SAMPLE_ICONS[index] ?? ReceiptText;
                  const flaggedFindingCount =
                    SAMPLE_PREVIEWS[index]?.flaggedFindingCount ?? 0;
                  return (
                    <button
                      key={bill.id}
                      type="button"
                      onClick={() => handleLoadSample(bill)}
                      className="group flex h-full w-full min-w-0 flex-col rounded-2xl border border-rule bg-paper/45 p-3.5 text-left transition duration-200 hover:-translate-y-0.5 hover:border-stamp/45 hover:bg-card hover:shadow-[0_16px_32px_-24px_rgba(20,25,24,0.6)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stamp/40"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-dashed border-rule pb-2.5">
                        <span className="mono-tabular text-[10.5px] font-medium uppercase tracking-[0.18em] text-stamp">
                          Sample {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="rounded-full border border-rule bg-card px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-ink-muted">
                          {bill.isEmergency ? "Emergency" : "Outpatient"}
                        </span>
                      </div>

                      <div className="mt-2.5 flex items-start gap-2.5">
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

                      <div className="mt-2.5 flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
                        <div className="min-w-0">
                          <p className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
                            Total billed
                          </p>
                          <p className="mono-tabular mt-0.5 whitespace-nowrap text-[1.5rem] font-bold leading-none tracking-tight text-ink sm:text-[1.7rem]">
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

                      <p className="mt-2.5 line-clamp-2 text-[13px] leading-5 text-ink-muted">
                        {bill.patientScenario}
                      </p>

                      <p
                        title={bill.sourceNote}
                        className="mt-1.5 line-clamp-1 border-t border-dashed border-rule/70 pt-2 text-[10px] leading-4 text-ink-muted/85"
                      >
                        <span className="font-semibold uppercase tracking-[0.1em]">
                          Source
                        </span>{" "}
                        {bill.sourceNote}
                      </p>

                      <div className="mt-auto flex items-center justify-between border-t border-rule pt-2.5 text-xs font-semibold text-stamp">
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
              className="space-y-4"
            >
              <div
                onDragEnter={handleDragOver}
                onDragOver={handleDragOver}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex min-h-[13rem] flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-6 text-center transition sm:px-8 ${
                  isDragging
                    ? "border-stamp bg-stamp-soft/70"
                    : "border-rule bg-paper/40 hover:border-stamp/40"
                }`}
              >
                <span
                  className={`flex h-12 w-12 items-center justify-center rounded-2xl border transition ${
                    isDragging
                      ? "border-stamp/30 bg-card text-stamp"
                      : "border-rule bg-card text-ink-muted"
                  }`}
                >
                  {isBusy ? (
                    <LoaderCircle
                      className="h-5 w-5 animate-spin text-stamp"
                      aria-hidden="true"
                    />
                  ) : (
                    <UploadCloud className="h-5 w-5" aria-hidden="true" />
                  )}
                </span>

                <h2 className="mt-3 font-serif text-2xl font-medium tracking-[-0.02em] text-ink">
                  {isDragging
                    ? "Drop the bill right here"
                    : "Drop your itemized bill here"}
                </h2>
                <p className="mt-1.5 max-w-md text-sm leading-6 text-ink-muted">
                  PDF with selectable text, CSV, TSV, or TXT. Parsing happens
                  entirely in this browser tab — nothing is uploaded.
                </p>

                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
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

                <p className="mt-2.5 text-xs text-ink-muted">
                  or drag and drop a file from your computer
                </p>
              </div>

              {pendingScan ? (
                <div className="rounded-xl border border-stamp/25 bg-stamp-soft/45 p-4">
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

                  {fireworksConnected ? (
                    <div className="mt-3 space-y-2">
                      <p className="text-[11px] leading-5 text-ink-muted">
                        Your bill stays on this device by default. Enabling
                        optional Fireworks AI sends only the selected bill
                        text/findings to Fireworks.
                      </p>
                      <details className="rounded-lg border border-rule bg-card/70">
                        <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-ink">
                          Preview extracted text
                        </summary>
                        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words border-t border-rule px-3 py-2 font-mono text-[11px] leading-5 text-ink">
                          {pendingScan.rawText.slice(0, 6000)}
                          {pendingScan.rawText.length > 6000 ? "\n…" : ""}
                        </pre>
                      </details>
                      <label className="flex cursor-pointer items-start gap-2 text-[11px] leading-5 text-ink-muted">
                        <input
                          type="checkbox"
                          checked={aiConsent}
                          onChange={(event) =>
                            setAiConsent(event.target.checked)
                          }
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-rule accent-stamp"
                        />
                        <span>
                          I consent to sending this extracted bill text to
                          Fireworks AI for extraction.
                        </span>
                      </label>
                    </div>
                  ) : null}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {fireworksConnected ? (
                      <button
                        type="button"
                        onClick={() => void handlePendingAiScan()}
                        disabled={isBusy || !aiConsent}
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
                  className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm leading-6 ${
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

              {nsaContextPanel}

              <details className="group rounded-xl border border-rule bg-paper/45">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
                  <span className="inline-flex items-center gap-2">
                    <FileText
                      className="h-4 w-4 text-ink-muted"
                      aria-hidden="true"
                    />
                    Supported formats
                  </span>
                  <ChevronDown
                    className="h-4 w-4 text-ink-muted transition group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div className="border-t border-rule px-4 py-3">
                  <ul className="space-y-2 text-xs leading-5 text-ink-muted">
                    <li>
                      <strong className="font-semibold text-ink">PDF:</strong>{" "}
                      selectable text, not a scanned photo. The PDF reader runs
                      locally via pdfjs-dist.
                    </li>
                    <li>
                      <strong className="font-semibold text-ink">
                        CSV / TSV:
                      </strong>{" "}
                      a header row with date, CPT/code, modifier, description,
                      quantity, and amount.
                    </li>
                    <li>
                      <strong className="font-semibold text-ink">TXT:</strong>{" "}
                      one service per line with a CPT/HCPCS code and a dollar
                      amount like{" "}
                      <span className="mono-tabular">$1,250.00</span>.
                    </li>
                  </ul>
                  <p className="mt-3 flex items-start gap-2 rounded-lg border border-verified/20 bg-verified-soft p-2.5 text-xs leading-5 text-verified">
                    <LockKeyhole
                      className="mt-0.5 h-3.5 w-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    Files stay on this device. Nothing leaves the browser unless
                    you explicitly run Fireworks AI scanning.
                  </p>
                </div>
              </details>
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
                    setAiConsent(false);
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

                <div className="mt-5">{nsaContextPanel}</div>

                {fireworksConnected ? (
                  <div className="mt-4 rounded-xl border border-amber/25 bg-amber-soft/35 p-3.5">
                    <p className="text-[11px] leading-5 text-ink-muted">
                      Your bill stays on this device by default. Enabling
                      optional Fireworks AI sends only the selected bill
                      text/findings to Fireworks.
                    </p>
                    <label className="mt-2 flex cursor-pointer items-start gap-2 text-[11px] leading-5 text-ink-muted">
                      <input
                        type="checkbox"
                        checked={aiConsent}
                        onChange={(event) =>
                          setAiConsent(event.target.checked)
                        }
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-rule accent-stamp"
                      />
                      <span>
                        I consent to sending this pasted bill text to Fireworks
                        AI for extraction.
                      </span>
                    </label>
                  </div>
                ) : null}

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
                        disabled={isAiScanning || !aiConsent}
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
      )}

      <p className="mt-7 flex items-center justify-center gap-2 text-center text-xs leading-5 text-ink-muted">
        <LockKeyhole
          className="h-3.5 w-3.5 shrink-0 text-verified"
          aria-hidden="true"
        />
        No accounts or server-side storage. Your bill stays on this device by
        default; optional Fireworks AI sends only selected bill text/findings
        when you consent.
      </p>
    </div>
  );
}
