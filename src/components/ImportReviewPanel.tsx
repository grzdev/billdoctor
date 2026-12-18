import { useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Pencil,
  Play,
  ReceiptText,
} from "lucide-react";
import { formatCents } from "../lib/auditEngine";
import type {
  ParsedBillResult,
  ParsedUnrecognizedLine,
} from "../lib/parsers";
import type { BillLineItem } from "../types/bill";

interface ImportReviewPanelProps {
  sourceLabel: string;
  result: ParsedBillResult;
  includedIds: Set<string>;
  onToggleItem: (itemId: string) => void;
  onDismissUnrecognized: (lineId: string) => void;
  onFixUnrecognized: (
    line: ParsedUnrecognizedLine,
    fixed: {
      cptCode: string;
      description: string;
      billedCents: number;
      serviceDate: string;
    },
  ) => void;
  onRunAudit: () => void;
  onBack: () => void;
  contextControls: ReactNode;
  isAiExtraction?: boolean;
  dismissedCount?: number;
}

const FIELD_CLASS =
  "w-full rounded-lg border border-rule bg-card px-3 py-2 text-sm text-ink placeholder:text-ink-muted/55 transition focus:border-stamp/50 focus:outline-none focus:ring-2 focus:ring-stamp/15";

function formatDollarsForInput(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function parseDollars(raw: string): number | null {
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

export function ImportReviewPanel({
  sourceLabel,
  result,
  includedIds,
  onToggleItem,
  onDismissUnrecognized,
  onFixUnrecognized,
  onRunAudit,
  onBack,
  contextControls,
  isAiExtraction = false,
  dismissedCount = 0,
}: ImportReviewPanelProps) {
  const [fixingId, setFixingId] = useState<string | null>(null);
  const [fixDate, setFixDate] = useState("");
  const [fixCpt, setFixCpt] = useState("");
  const [fixDescription, setFixDescription] = useState("");
  const [fixBilled, setFixBilled] = useState("");
  const [fixError, setFixError] = useState<string | null>(null);

  const selectedCount = result.items.filter((item) =>
    includedIds.has(item.id),
  ).length;
  const excludedCount = result.items.length - selectedCount;
  const creditsTotalCents = result.credits.reduce(
    (total, credit) => total + credit.amountCents,
    0,
  );
  const unrecognizedTotalCents = result.unrecognizedLines.reduce(
    (total, line) => total + line.amountCents,
    0,
  );

  const startFix = (line: ParsedUnrecognizedLine) => {
    setFixingId(line.id);
    setFixDate(line.serviceDate);
    setFixCpt("");
    setFixDescription(line.description);
    setFixBilled(formatDollarsForInput(line.amountCents));
    setFixError(null);
  };

  const handleFixSubmit = (
    event: FormEvent<HTMLFormElement>,
    line: ParsedUnrecognizedLine,
  ) => {
    event.preventDefault();
    const cptCode = fixCpt.trim().toUpperCase();
    if (!/^(?:\d{5}|[A-Z]\d{4})$/.test(cptCode)) {
      setFixError(
        "Enter a valid 5-character CPT or HCPCS code, such as 99213 or G0463.",
      );
      return;
    }
    const billedCents = parseDollars(fixBilled);
    if (billedCents === null) {
      setFixError("Enter a billed amount greater than zero, such as 55.00.");
      return;
    }
    onFixUnrecognized(line, {
      cptCode,
      description: fixDescription.trim() || `CPT ${cptCode}`,
      billedCents,
      serviceDate: fixDate,
    });
    setFixingId(null);
    setFixError(null);
  };

  const hasWarnings =
    result.credits.length > 0 ||
    result.unrecognizedLines.length > 0 ||
    dismissedCount > 0 ||
    isAiExtraction;

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-stamp">
            <span className="h-px w-6 bg-stamp" aria-hidden="true" />
            Import Review
          </p>
          <h2 className="mt-1.5 font-serif text-2xl font-medium tracking-[-0.02em] text-ink">
            Review parsed charges before auditing
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-ink-muted">
            Source: <span className="font-semibold text-ink">{sourceLabel}</span>{" "}
            · {result.items.length} recognized charge
            {result.items.length === 1 ? "" : "s"} · {result.credits.length}{" "}
            credit{result.credits.length === 1 ? "" : "s"} ·{" "}
            {result.unrecognizedLines.length} unrecognized line
            {result.unrecognizedLines.length === 1 ? "" : "s"}
            {dismissedCount > 0 ? ` · ${dismissedCount} dismissed` : ""}
          </p>
        </div>

        <button
          type="button"
          onClick={onBack}
          className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border border-rule bg-card px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to intake
        </button>
      </div>

      {isAiExtraction ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-stamp/25 bg-stamp-soft/45 px-3.5 py-3 text-xs leading-5 text-ink">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-stamp"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold text-stamp">
              AI-extracted charges require verification
            </p>
            <p className="mt-0.5 text-ink-muted">
              Fireworks extraction may omit credits, adjustments, or other
              lines. Compare every extracted charge against the complete
              itemized statement before relying on these totals. The audit will
              be labeled as a reviewed subtotal, not a complete statement
              total.
            </p>
          </div>
        </div>
      ) : null}

      {hasWarnings ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber/30 bg-amber-soft/55 px-3.5 py-3 text-xs leading-5 text-ink">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-amber"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold text-ink">
              Partial import — review before auditing
            </p>
            <p className="mt-0.5 text-ink-muted">
              Credits, unrecognized lines, and dismissed lines are kept out of
              the audit unless you fix and include them. Dismissed lines stay
              in the exclusion history, and all notes are preserved in the
              dispute letter, phone script, and JSON receipt. The audited total
              is a reviewed subtotal, not a complete statement total.
            </p>
          </div>
        </div>
      ) : null}

      {/* Recognized charges */}
      <div className="rounded-xl border border-rule bg-paper/35">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-3.5 py-2.5">
          <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-ink">
            <ReceiptText className="h-4 w-4 text-ink-muted" aria-hidden="true" />
            Recognized charges
          </h3>
          <span className="mono-tabular text-[11px] text-ink-muted">
            {selectedCount} included · {excludedCount} excluded
          </span>
        </div>

        {result.items.length === 0 ? (
          <p className="px-3.5 py-4 text-xs leading-5 text-ink-muted">
            No recognized charges yet. Fix an unrecognized line below or go
            back to upload/paste a different statement.
          </p>
        ) : (
          <ul className="divide-y divide-rule/70">
            {result.items.map((item: BillLineItem) => {
              const included = includedIds.has(item.id);
              return (
                <li
                  key={item.id}
                  className={`flex items-start gap-3 px-3.5 py-2.5 ${
                    included ? "" : "bg-paper/50 opacity-60"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={included}
                    onChange={() => onToggleItem(item.id)}
                    aria-label={`${included ? "Exclude" : "Include"} ${item.cptCode} ${item.description}`}
                    className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-rule accent-stamp"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mono-tabular inline-flex items-center rounded-md border border-ink/15 bg-ink px-2 py-0.5 text-[11px] font-semibold text-card">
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
                      <span className="mono-tabular text-[10.5px] text-ink-muted">
                        {item.serviceDate || "No date"}
                      </span>
                      <span className="text-[10.5px] text-ink-muted">
                        Qty <span className="mono-tabular">{item.quantity}</span>
                      </span>
                    </div>
                    <p className="mt-1 text-sm leading-5 text-ink">
                      {item.description}
                    </p>
                  </div>
                  <span className="mono-tabular shrink-0 text-sm font-semibold text-ink">
                    {formatCents(item.billedCents)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Credits */}
      {result.credits.length > 0 ? (
        <div className="rounded-xl border border-rule bg-paper/35">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-3.5 py-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-ink">
              <Check className="h-4 w-4 text-verified" aria-hidden="true" />
              Credits &amp; adjustments
            </h3>
            <span className="mono-tabular text-[11px] text-verified">
              {formatCents(creditsTotalCents)} excluded from charges
            </span>
          </div>
          <ul className="divide-y divide-rule/70">
            {result.credits.map((credit) => (
              <li
                key={credit.id}
                className="flex items-start justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {credit.cptCode ? (
                      <span className="mono-tabular rounded border border-rule bg-card px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                        {credit.cptCode}
                        {credit.modifiers.length > 0
                          ? `-${credit.modifiers.join("-")}`
                          : ""}
                      </span>
                    ) : null}
                    <span className="mono-tabular text-[10.5px] text-ink-muted">
                      {credit.serviceDate || "No date"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm leading-5 text-ink">
                    {credit.description}
                  </p>
                  <p className="mt-0.5 text-[10.5px] leading-4 text-ink-muted">
                    Kept separate as a credit; never counted as a positive
                    charge.
                  </p>
                </div>
                <span className="mono-tabular shrink-0 text-sm font-semibold text-verified">
                  {formatCents(credit.amountCents)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Unrecognized lines */}
      {result.unrecognizedLines.length > 0 ? (
        <div className="rounded-xl border border-amber/25 bg-amber-soft/25">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber/20 px-3.5 py-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-ink">
              <AlertTriangle
                className="h-4 w-4 text-amber"
                aria-hidden="true"
              />
              Unrecognized lines
            </h3>
            <span className="mono-tabular text-[11px] text-amber">
              {formatCents(unrecognizedTotalCents)} not in audit
            </span>
          </div>

          <ul className="divide-y divide-amber/15">
            {result.unrecognizedLines.map((line) => {
              const isFixing = fixingId === line.id;
              return (
                <li key={line.id} className="px-3.5 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-ink">
                          {line.description}
                        </p>
                        <span className="mono-tabular text-sm font-semibold text-ink">
                          {formatCents(line.amountCents)}
                        </span>
                        <span className="mono-tabular text-[10.5px] text-ink-muted">
                          {line.serviceDate || "No date"}
                        </span>
                      </div>
                      <p className="mono-tabular mt-1 break-words text-[10.5px] leading-4 text-ink-muted">
                        Line {line.lineNumber}: {line.rawText}
                      </p>
                      <p className="mt-0.5 text-[10.5px] leading-4 text-amber">
                        {line.reason}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          isFixing ? setFixingId(null) : startFix(line)
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-amber/30 bg-card px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        {isFixing ? "Cancel fix" : "Fix & include"}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissUnrecognized(line.id)}
                        className="rounded-md border border-rule bg-card px-2.5 py-1 text-[11px] font-semibold text-ink-muted transition hover:border-stamp/35 hover:text-ink"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>

                  {isFixing ? (
                    <form
                      onSubmit={(event) => handleFixSubmit(event, line)}
                      className="mt-3 rounded-lg border border-rule bg-card p-3"
                      noValidate
                    >
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                        <div className="col-span-1 sm:col-span-2">
                          <label
                            htmlFor={`fix-date-${line.id}`}
                            className="mb-1 block text-[10.5px] font-semibold text-ink"
                          >
                            Service date
                          </label>
                          <input
                            id={`fix-date-${line.id}`}
                            type="date"
                            value={fixDate}
                            onChange={(event) => setFixDate(event.target.value)}
                            className={FIELD_CLASS}
                          />
                        </div>
                        <div className="col-span-1 sm:col-span-2">
                          <label
                            htmlFor={`fix-cpt-${line.id}`}
                            className="mb-1 block text-[10.5px] font-semibold text-ink"
                          >
                            CPT / HCPCS
                          </label>
                          <input
                            id={`fix-cpt-${line.id}`}
                            type="text"
                            value={fixCpt}
                            onChange={(event) => {
                              setFixCpt(event.target.value.toUpperCase());
                              if (fixError) setFixError(null);
                            }}
                            placeholder="e.g. 99213"
                            maxLength={5}
                            autoComplete="off"
                            spellCheck={false}
                            className={`${FIELD_CLASS} mono-tabular uppercase`}
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-2">
                          <label
                            htmlFor={`fix-billed-${line.id}`}
                            className="mb-1 block text-[10.5px] font-semibold text-ink"
                          >
                            Billed dollars
                          </label>
                          <input
                            id={`fix-billed-${line.id}`}
                            type="text"
                            inputMode="decimal"
                            value={fixBilled}
                            onChange={(event) => {
                              setFixBilled(event.target.value);
                              if (fixError) setFixError(null);
                            }}
                            className={`${FIELD_CLASS} mono-tabular`}
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-6">
                          <label
                            htmlFor={`fix-desc-${line.id}`}
                            className="mb-1 block text-[10.5px] font-semibold text-ink"
                          >
                            Description
                          </label>
                          <input
                            id={`fix-desc-${line.id}`}
                            type="text"
                            value={fixDescription}
                            onChange={(event) =>
                              setFixDescription(event.target.value)
                            }
                            className={FIELD_CLASS}
                          />
                        </div>
                      </div>

                      {fixError ? (
                        <p
                          role="alert"
                          className="mt-2 rounded-md border border-stamp/25 bg-stamp-soft px-2.5 py-1.5 text-xs text-stamp"
                        >
                          {fixError}
                        </p>
                      ) : null}

                      <div className="mt-3 flex justify-end">
                        <button
                          type="submit"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-stamp bg-stamp px-3 py-2 text-xs font-semibold text-white transition hover:bg-stamp/90"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Add to audit
                        </button>
                      </div>
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {dismissedCount > 0 ? (
        <p className="rounded-lg border border-amber/25 bg-amber-soft/35 px-3 py-2 text-[11px] leading-5 text-ink-muted">
          {dismissedCount} dismissed unrecognized line
          {dismissedCount === 1 ? "" : "s"} kept in the audit's exclusion
          history and preserved in warnings.
        </p>
      ) : null}

      {contextControls}

      <div className="flex flex-col-reverse gap-3 border-t border-rule pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs leading-5 text-ink-muted">
          {selectedCount === 0
            ? "Include or fix at least one charge to run the audit."
            : `Audit will include ${selectedCount} selected charge${selectedCount === 1 ? "" : "s"}. You can still edit lines after auditing.`}
        </p>
        <button
          type="button"
          onClick={onRunAudit}
          disabled={selectedCount === 0}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-stamp bg-stamp px-5 py-3 text-sm font-semibold text-white shadow-[0_10px_24px_-16px_rgba(200,55,45,0.9)] transition hover:bg-stamp/90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Play className="h-4 w-4" aria-hidden="true" />
          Run Audit on {selectedCount} charge{selectedCount === 1 ? "" : "s"}
        </button>
      </div>
    </section>
  );
}
