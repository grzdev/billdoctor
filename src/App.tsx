import { useEffect, useRef, useState } from "react";
import { ActionKit } from "./components/ActionKit";
import { AuditLedger } from "./components/AuditLedger";
import { FireworksBoostBar } from "./components/FireworksBoostBar";
import { Header } from "./components/Header";
import { Modal } from "./components/Modal";
import {
  IntakeDesk,
  type AuditLaunchOptions,
} from "./components/IntakeDesk";
import { auditBill, type AuditBillInput } from "./lib/auditEngine";
import { readSessionValue, writeSessionValue } from "./lib/browser";
import {
  FIREWORKS_DEFAULT_MODEL,
  type ScanTelemetry,
} from "./lib/fireworksClient";
import type { BillAuditReport, BillLineItem } from "./types/bill";

const SESSION_KEY_API = "billdoctor.fireworks.apiKey";
const SESSION_KEY_MODEL = "billdoctor.fireworks.model";

interface ActiveAuditContext {
  billTitle: string;
  facilityName: string;
  isEmergency: boolean;
  facilityInNetwork: boolean;
}

interface RemovedLineState {
  item: BillLineItem;
  index: number;
  previousSelectedIds: Set<string>;
}

type ConfirmState =
  | { kind: "landing" }
  | { kind: "replace"; input: AuditBillInput; options?: AuditLaunchOptions };

function scrollToTop() {
  if (typeof window !== "undefined") {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function contextForReport(report: BillAuditReport): ActiveAuditContext {
  return {
    billTitle: report.billTitle,
    facilityName: report.facilityName,
    isEmergency: false,
    facilityInNetwork: false,
  };
}

export default function App() {
  const [report, setReport] = useState<BillAuditReport | null>(null);
  const [auditContext, setAuditContext] = useState<ActiveAuditContext | null>(
    null,
  );
  const [selectedFindingIds, setSelectedFindingIds] = useState<Set<string>>(
    new Set(),
  );
  const [sessionId, setSessionId] = useState(0);
  const [scanTelemetry, setScanTelemetry] = useState<ScanTelemetry | null>(
    null,
  );
  const [auditSourceNote, setAuditSourceNote] = useState<string | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [newBillModalOpen, setNewBillModalOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [removedLine, setRemovedLine] = useState<RemovedLineState | null>(null);
  const removedTimerRef = useRef<number | null>(null);

  // Fireworks settings live in React state + this tab's sessionStorage only.
  const [fireworksApiKey, setFireworksApiKey] = useState(
    () => readSessionValue(SESSION_KEY_API) ?? "",
  );
  const [fireworksModel, setFireworksModel] = useState(
    () => readSessionValue(SESSION_KEY_MODEL) || FIREWORKS_DEFAULT_MODEL,
  );

  useEffect(() => {
    writeSessionValue(SESSION_KEY_API, fireworksApiKey);
  }, [fireworksApiKey]);

  useEffect(() => {
    writeSessionValue(SESSION_KEY_MODEL, fireworksModel);
  }, [fireworksModel]);

  useEffect(
    () => () => {
      if (removedTimerRef.current !== null) {
        window.clearTimeout(removedTimerRef.current);
      }
    },
    [],
  );

  const clearRemovedToast = () => {
    if (removedTimerRef.current !== null) {
      window.clearTimeout(removedTimerRef.current);
      removedTimerRef.current = null;
    }
    setRemovedLine(null);
  };

  const applyAudit = (
    input: AuditBillInput,
    options?: AuditLaunchOptions,
  ) => {
    const nextReport = auditBill(input);
    setReport(nextReport);
    setAuditContext({
      billTitle: input.billTitle,
      facilityName: input.facilityName,
      isEmergency: input.isEmergency ?? false,
      facilityInNetwork: input.facilityInNetwork ?? false,
    });
    setSelectedFindingIds(
      new Set(nextReport.findings.map((finding) => finding.id)),
    );
    setScanTelemetry(options?.telemetry ?? null);
    setAuditSourceNote(options?.sourceNote ?? null);
    setSessionId((current) => current + 1);
    setNewBillModalOpen(false);
    setAiModalOpen(false);
    setConfirmState(null);
    clearRemovedToast();
    scrollToTop();
  };

  const handleAudit = (
    input: AuditBillInput,
    options?: AuditLaunchOptions,
  ) => {
    // Never silently discard an active audit: ask before replacing it.
    if (report) {
      setConfirmState({ kind: "replace", input, options });
      return;
    }
    applyAudit(input, options);
  };

  const handleOpenNewBill = () => {
    setNewBillModalOpen(true);
  };

  const handleNewBillModalClose = () => {
    setConfirmState(null);
    setNewBillModalOpen(false);
  };

  const handleKeepCurrentBill = () => {
    setConfirmState(null);
    setNewBillModalOpen(false);
  };

  const resetToLanding = () => {
    setReport(null);
    setAuditContext(null);
    setSelectedFindingIds(new Set());
    setScanTelemetry(null);
    setAuditSourceNote(null);
    setNewBillModalOpen(false);
    setAiModalOpen(false);
    setConfirmState(null);
    clearRemovedToast();
    scrollToTop();
  };

  const handleBrandClick = () => {
    if (report) {
      setConfirmState({ kind: "landing" });
      return;
    }
    setNewBillModalOpen(false);
    setAiModalOpen(false);
    scrollToTop();
  };

  const handleConfirmDiscard = () => {
    if (!confirmState) {
      return;
    }
    if (confirmState.kind === "replace") {
      applyAudit(confirmState.input, confirmState.options);
      return;
    }
    resetToLanding();
  };

  const handleFireworksConnect = (apiKey: string, model: string) => {
    setFireworksApiKey(apiKey);
    setFireworksModel(model || FIREWORKS_DEFAULT_MODEL);
    setAiModalOpen(false);
  };

  const handleFireworksDisconnect = () => {
    setFireworksApiKey("");
  };

  const handleToggleFinding = (findingId: string) => {
    setSelectedFindingIds((current) => {
      const next = new Set(current);
      if (next.has(findingId)) {
        next.delete(findingId);
      } else {
        next.add(findingId);
      }
      return next;
    });
  };

  const handleSetFindingsSelected = (
    findingIds: string[],
    selected: boolean,
  ) => {
    setSelectedFindingIds((current) => {
      const next = new Set(current);
      for (const findingId of findingIds) {
        if (selected) {
          next.add(findingId);
        } else {
          next.delete(findingId);
        }
      }
      return next;
    });
  };

  const handleSelectAllFindings = () => {
    if (!report) {
      return;
    }
    setSelectedFindingIds(
      new Set(report.findings.map((finding) => finding.id)),
    );
  };

  const handleSelectPricingOnly = () => {
    if (!report) {
      return;
    }
    setSelectedFindingIds(
      new Set(
        report.findings
          .filter((finding) => finding.type === "markup")
          .map((finding) => finding.id),
      ),
    );
  };

  const handleSelectBillingChecks = () => {
    if (!report) {
      return;
    }
    setSelectedFindingIds(
      new Set(
        report.findings
          .filter((finding) => finding.type !== "markup")
          .map((finding) => finding.id),
      ),
    );
  };

  const handleClearAllFindings = () => {
    setSelectedFindingIds(new Set());
  };

  const reauditWithItems = (
    items: BillLineItem[],
    previousFindingIds: Set<string>,
    preserveExistingSelection = true,
  ) => {
    if (!report) {
      return null;
    }
    const context = auditContext ?? contextForReport(report);
    const nextReport = auditBill({
      ...context,
      items,
      importWarnings: report.importWarnings,
      importExclusions: report.importExclusions,
      totalBasis: report.totalBasis,
    });
    setReport(nextReport);
    setSelectedFindingIds((current) => {
      const next = new Set<string>();
      for (const finding of nextReport.findings) {
        if (
          !previousFindingIds.has(finding.id) ||
          (preserveExistingSelection && current.has(finding.id))
        ) {
          next.add(finding.id);
        }
      }
      return next;
    });
    return nextReport;
  };

  const handleAddItem = (item: BillLineItem) => {
    if (!report) {
      return;
    }
    const previousFindingIds = new Set(
      report.findings.map((finding) => finding.id),
    );
    clearRemovedToast();
    reauditWithItems([...report.items, item], previousFindingIds);
  };

  const handleUpdateItem = (updatedItem: BillLineItem) => {
    if (!report) {
      return;
    }
    const previousFindingIds = new Set(
      report.findings.map((finding) => finding.id),
    );
    clearRemovedToast();
    reauditWithItems(
      report.items.map((item) =>
        item.id === updatedItem.id ? updatedItem : item,
      ),
      previousFindingIds,
    );
  };

  const handleRemoveItem = (itemId: string) => {
    if (!report) {
      return;
    }

    const index = report.items.findIndex((item) => item.id === itemId);
    const removedItem = index >= 0 ? report.items[index] : undefined;
    if (!removedItem) {
      return;
    }

    const previousFindingIds = new Set(
      report.findings.map((finding) => finding.id),
    );
    const previousSelectedIds = new Set(selectedFindingIds);

    reauditWithItems(
      report.items.filter((item) => item.id !== itemId),
      previousFindingIds,
    );

    setRemovedLine({
      item: removedItem,
      index,
      previousSelectedIds,
    });
    if (removedTimerRef.current !== null) {
      window.clearTimeout(removedTimerRef.current);
    }
    removedTimerRef.current = window.setTimeout(() => {
      setRemovedLine(null);
      removedTimerRef.current = null;
    }, 6500);
  };

  const handleUndoRemove = () => {
    if (!report || !removedLine) {
      return;
    }

    const nextItems = [...report.items];
    const insertAt = Math.min(removedLine.index, nextItems.length);
    nextItems.splice(insertAt, 0, removedLine.item);

    const context = auditContext ?? contextForReport(report);
    const nextReport = auditBill({
      ...context,
      items: nextItems,
      importWarnings: report.importWarnings,
      importExclusions: report.importExclusions,
      totalBasis: report.totalBasis,
    });
    setReport(nextReport);
    setSelectedFindingIds(
      new Set(
        Array.from(removedLine.previousSelectedIds).filter((id) =>
          nextReport.findings.some((finding) => finding.id === id),
        ),
      ),
    );
    clearRemovedToast();
  };

  const isLandingConfirm = confirmState?.kind === "landing";

  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <Header
        hasAudit={report !== null}
        onNewBill={handleOpenNewBill}
        onBrandClick={handleBrandClick}
        fireworksConnected={fireworksApiKey.trim().length > 0}
        fireworksModel={fireworksModel}
        onOpenAiBoost={() => setAiModalOpen(true)}
      />

      <main className="flex-1">
        {report ? (
          <div className="mx-auto max-w-7xl space-y-8 px-4 py-6 sm:px-6 sm:py-8 lg:px-8 lg:py-9">
            <AuditLedger
              key={`ledger-${sessionId}`}
              report={report}
              selectedFindingIds={selectedFindingIds}
              onToggleFinding={handleToggleFinding}
              onSetFindingsSelected={handleSetFindingsSelected}
              onSelectAllFindings={handleSelectAllFindings}
              onSelectPricingOnly={handleSelectPricingOnly}
              onSelectBillingChecks={handleSelectBillingChecks}
              onClearAllFindings={handleClearAllFindings}
              onAddItem={handleAddItem}
              onUpdateItem={handleUpdateItem}
              onRemoveItem={handleRemoveItem}
              scanTelemetry={scanTelemetry}
              sourceNote={auditSourceNote}
            />

            <ActionKit
              key={`actions-${sessionId}`}
              report={report}
              selectedFindingIds={selectedFindingIds}
              fireworksApiKey={fireworksApiKey}
              fireworksModel={fireworksModel}
              onOpenAiBoost={() => setAiModalOpen(true)}
            />
          </div>
        ) : (
          <IntakeDesk
            onAudit={handleAudit}
            fireworksApiKey={fireworksApiKey}
            fireworksModel={fireworksModel}
          />
        )}
      </main>

      <footer className="border-t border-rule bg-paper/70 print:hidden">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-6 text-xs leading-5 text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p className="max-w-4xl">
            Informational billing audit tool using illustrative CY 2025 CMS
            Medicare reference benchmarks — not legal or medical advice. Built
            with Fireworks Nexus Auto.
          </p>
          <p className="shrink-0 font-serif text-sm italic text-ink-muted">
            Read every line. Keep your pen red.
          </p>
        </div>
      </footer>

      {removedLine ? (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-[90] flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/15 bg-ink px-4 py-2.5 text-xs font-medium text-card shadow-2xl sm:text-sm"
        >
          <span>Line removed —</span>
          <button
            type="button"
            onClick={handleUndoRemove}
            className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/20"
          >
            Undo
          </button>
        </div>
      ) : null}

      <Modal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        title="Fireworks Open-Weight AI Boost"
        subtitle="Optional: connect a Fireworks API key for messy-bill extraction and live call rehearsal. Without a key, BillDoctor stays in Local Deterministic Mode."
        size="md"
      >
        <FireworksBoostBar
          apiKey={fireworksApiKey}
          model={fireworksModel}
          onConnect={handleFireworksConnect}
          onDisconnect={handleFireworksDisconnect}
        />
      </Modal>

      <Modal
        open={newBillModalOpen}
        onClose={handleNewBillModalClose}
        title="Audit Another Bill"
        subtitle="Switch sample, upload a PDF/CSV, or paste a new bill — Cancel to keep your current audit"
        size="xl"
      >
        <IntakeDesk
          onAudit={handleAudit}
          fireworksApiKey={fireworksApiKey}
          fireworksModel={fireworksModel}
          compact
        />
        <div className="mt-4 flex items-center justify-end border-t border-rule pt-4">
          <button
            type="button"
            onClick={handleKeepCurrentBill}
            className="rounded-lg border border-rule bg-card px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
          >
            Keep current bill
          </button>
        </div>
      </Modal>

      <Modal
        open={confirmState !== null}
        onClose={() => setConfirmState(null)}
        title={
          isLandingConfirm ? "Discard current audit?" : "Replace current audit?"
        }
        subtitle={
          isLandingConfirm
            ? "Returning to the landing screen will clear this bill and its selected findings."
            : "Starting a new audit will replace the current bill and its selected findings. Choose Keep current bill to return to your audit."
        }
        size="md"
      >
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={() => {
              if (isLandingConfirm) {
                setConfirmState(null);
              } else {
                handleKeepCurrentBill();
              }
            }}
            className="rounded-lg border border-rule bg-card px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
          >
            Keep current bill
          </button>
          <button
            type="button"
            onClick={handleConfirmDiscard}
            className="rounded-lg border border-stamp bg-stamp px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-stamp/90"
          >
            {isLandingConfirm
              ? "Discard & return to landing"
              : "Replace with new bill"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
