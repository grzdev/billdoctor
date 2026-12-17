import { useEffect, useState } from "react";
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

function scrollToTop() {
  if (typeof window !== "undefined") {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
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

  const handleAudit = (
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
    scrollToTop();
  };

  const handleOpenNewBill = () => {
    setNewBillModalOpen(true);
  };

  const handleBrandClick = () => {
    setReport(null);
    setAuditContext(null);
    setSelectedFindingIds(new Set());
    setScanTelemetry(null);
    setAuditSourceNote(null);
    setNewBillModalOpen(false);
    setAiModalOpen(false);
    scrollToTop();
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

  const handleClearAllFindings = () => {
    setSelectedFindingIds(new Set());
  };

  const handleAddItem = (item: BillLineItem) => {
    if (!report) {
      return;
    }

    const context: ActiveAuditContext = auditContext ?? {
      billTitle: report.billTitle,
      facilityName: report.facilityName,
      isEmergency: false,
      facilityInNetwork: false,
    };

    const previousFindingIds = new Set(
      report.findings.map((finding) => finding.id),
    );
    const nextReport = auditBill({
      ...context,
      items: [...report.items, item],
    });

    setReport(nextReport);
    setSelectedFindingIds((current) => {
      const next = new Set<string>();
      for (const finding of nextReport.findings) {
        // Keep existing toggles; select findings created by the new line.
        if (!previousFindingIds.has(finding.id) || current.has(finding.id)) {
          next.add(finding.id);
        }
      }
      return next;
    });
  };

  const handleRemoveItem = (itemId: string) => {
    if (!report) {
      return;
    }

    const context: ActiveAuditContext = auditContext ?? {
      billTitle: report.billTitle,
      facilityName: report.facilityName,
      isEmergency: false,
      facilityInNetwork: false,
    };

    const previousFindingIds = new Set(
      report.findings.map((finding) => finding.id),
    );
    const nextReport = auditBill({
      ...context,
      items: report.items.filter((item) => item.id !== itemId),
    });

    setReport(nextReport);
    setSelectedFindingIds((current) => {
      const next = new Set<string>();
      for (const finding of nextReport.findings) {
        if (!previousFindingIds.has(finding.id) || current.has(finding.id)) {
          next.add(finding.id);
        }
      }
      return next;
    });
  };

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
              onClearAllFindings={handleClearAllFindings}
              onAddItem={handleAddItem}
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
        onClose={() => setNewBillModalOpen(false)}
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
      </Modal>
    </div>
  );
}
