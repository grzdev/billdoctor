import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileJson,
  Headset,
  LoaderCircle,
  Mail,
  Phone,
  Printer,
  RotateCcw,
  Send,
  Sparkles,
  User,
} from "lucide-react";
import { computeSelectedTotals, formatCents } from "../lib/auditEngine";
import { copyTextToClipboard, downloadTextFile } from "../lib/browser";
import {
  runBillingDeskTurn,
  shortModelName,
  type FireworksChatMessage,
} from "../lib/fireworksClient";
import {
  buildAuditReceiptJson,
  generateDisputeLetter,
  generatePhoneScript,
  type PhoneScript,
} from "../lib/letterGenerator";
import {
  buildDemoRehearsalTurns,
  type DemoRehearsalTurn,
} from "../lib/rehearsalDemo";
import type { BillAuditReport } from "../types/bill";

interface ActionKitProps {
  report: BillAuditReport;
  selectedFindingIds: Set<string>;
  fireworksApiKey: string;
  fireworksModel: string;
  onOpenAiBoost: () => void;
}

type ActionTab = "letter" | "phone" | "json" | "rehearsal";
type CopyTarget = "letter" | "json";

const ACTION_TABS: Array<{
  id: ActionTab;
  label: string;
  shortLabel: string;
  hint: string;
  icon: typeof Mail;
}> = [
  {
    id: "letter",
    label: "Dispute Letter",
    shortLabel: "Dispute Letter",
    hint: "Editable & printable",
    icon: Mail,
  },
  {
    id: "phone",
    label: "3-Min Phone Script",
    shortLabel: "Phone Script",
    hint: "Talking points & rebuttals",
    icon: Phone,
  },
  {
    id: "json",
    label: "Audit JSON",
    shortLabel: "Audit JSON",
    hint: "Portable receipt",
    icon: FileJson,
  },
  {
    id: "rehearsal",
    label: "Live Call Rehearsal",
    shortLabel: "Live Rehearsal",
    hint: "Practice the billing call",
    icon: Headset,
  },
];

const INPUT_CLASS =
  "w-full rounded-lg border border-rule bg-card px-3 py-2 text-sm text-ink placeholder:text-ink-muted/55 transition focus:border-stamp/50 focus:outline-none focus:ring-2 focus:ring-stamp/15";

function PhoneScriptView({ script }: { script: PhoneScript }) {
  const [checkedPoints, setCheckedPoints] = useState<boolean[]>(() =>
    script.talkingPoints.map(() => false),
  );

  useEffect(() => {
    setCheckedPoints(script.talkingPoints.map(() => false));
  }, [script]);

  const checkedCount = checkedPoints.filter(Boolean).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 className="font-serif text-2xl font-medium tracking-[-0.02em] text-ink">
            3-minute billing-desk call
          </h3>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-muted">
            Check off points as you make them. Open an objection to see the
            response tailored to your selected findings.
          </p>
        </div>
        <span className="mono-tabular shrink-0 rounded-full border border-rule bg-paper/60 px-3 py-1 text-[11px] text-ink-muted">
          {checkedCount} / {script.talkingPoints.length} points checked
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="space-y-4">
          <section className="rounded-xl border border-rule bg-paper/45 p-4 sm:p-5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-verified">
              Opening
            </p>
            <p className="mt-2 text-sm leading-6 text-ink">{script.opening}</p>
          </section>

          <section className="rounded-xl border border-rule bg-paper/45 p-4 sm:p-5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stamp">
              Closing
            </p>
            <p className="mt-2 text-sm leading-6 text-ink">{script.closing}</p>
          </section>
        </div>

        <div className="space-y-5">
          <section>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-muted">
              Talking points
            </p>
            <div className="mt-3 space-y-2.5">
              {script.talkingPoints.map((point, index) => {
                const isChecked = checkedPoints[index] ?? false;
                return (
                  <label
                    key={`${index}-${point.slice(0, 28)}`}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                      isChecked
                        ? "border-rule bg-card"
                        : "border-rule/70 bg-paper/30 opacity-60"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() =>
                        setCheckedPoints((current) => {
                          const next = [...current];
                          next[index] = !(next[index] ?? false);
                          return next;
                        })
                      }
                      className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-rule accent-stamp"
                    />
                    <span
                      className={`text-sm leading-6 ${
                        isChecked
                          ? "text-ink"
                          : "text-ink-muted line-through decoration-rule"
                      }`}
                    >
                      {point}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>

          <section>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-muted">
              Objection handling
            </p>
            <div className="mt-3 space-y-2.5">
              {script.rebuttals.map((rebuttal, index) => (
                <details
                  key={`${index}-${rebuttal.objection.slice(0, 28)}`}
                  className="group rounded-xl border border-rule bg-paper/35 open:border-amber/35 open:bg-amber-soft/25"
                >
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-3 px-4 py-3.5 text-sm font-semibold leading-6 text-ink [&::-webkit-details-marker]:hidden">
                    <span>
                      <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.14em] text-amber">
                        Objection {String(index + 1).padStart(2, "0")}
                      </span>
                      {rebuttal.objection}
                    </span>
                    <ChevronDown
                      className="mt-1 h-4 w-4 shrink-0 text-ink-muted transition group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="border-t border-rule/70 px-4 pb-4 pt-3 text-sm leading-6 text-ink-muted">
                    {rebuttal.response}
                  </div>
                </details>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

interface RehearsalMessage {
  id: string;
  role: "user" | "assistant";
  mode: "greeting" | "live" | "demo";
  content: string;
  latencyMs?: number;
  tokensPerSec?: number;
  model?: string;
  coachingTip?: string;
}

const REHEARSAL_GREETING =
  "Billing office, this is the account review desk. How can I help with your statement today?";

const DEMO_CLOSING_TURN: DemoRehearsalTurn = {
  id: "demo-closing",
  findingId: null,
  cptCode: null,
  serviceDate: null,
  type: "general",
  reply:
    "I've noted your dispute for supervisor review. I can't promise a specific adjustment on this call, but the account will stay open while it's reviewed.",
  coachingTip:
    "Before hanging up, ask for written confirmation of the disputed amount, a 30-day billing hold, and the complete itemized UB-04.",
};

function formatRehearsalTokPerSec(tokensPerSec: number | undefined): string {
  if (tokensPerSec === undefined || !Number.isFinite(tokensPerSec)) {
    return "—";
  }
  return tokensPerSec >= 100
    ? String(Math.round(tokensPerSec))
    : tokensPerSec.toFixed(1);
}

function RehearsalBubble({ message }: { message: RehearsalMessage }) {
  const isUser = message.role === "user";

  return (
    <div
      className={`flex items-end gap-2 ${
        isUser ? "justify-end" : "justify-start"
      }`}
    >
      {!isUser ? (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-rule bg-card text-ink-muted">
          <Headset className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      ) : null}

      <div
        className={`max-w-[88%] rounded-2xl border px-3.5 py-2.5 text-sm leading-6 ${
          isUser
            ? "rounded-br-sm border-ink bg-ink text-card"
            : "rounded-bl-sm border-rule bg-card text-ink"
        }`}
      >
        <p>{message.content}</p>

        {!isUser && message.mode === "live" ? (
          <p className="mono-tabular mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-t border-rule/70 pt-2 text-[10px] text-stamp">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {message.latencyMs ?? 0} ms ·{" "}
            {formatRehearsalTokPerSec(message.tokensPerSec)} tok/s ·{" "}
            {shortModelName(message.model ?? "")}
          </p>
        ) : null}

        {!isUser && message.coachingTip ? (
          <div className="mt-2 rounded-lg border border-amber/25 bg-amber-soft/60 px-2.5 py-2 text-xs leading-5 text-ink-muted">
            <span className="font-semibold text-amber">Coach: </span>
            {message.coachingTip}
          </div>
        ) : null}
      </div>

      {isUser ? (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink/20 bg-stamp-soft text-stamp">
          <User className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      ) : null}
    </div>
  );
}

function CallRehearsal({
  report,
  selectedFindingIds,
  fireworksApiKey,
  fireworksModel,
  onOpenAiBoost,
}: {
  report: BillAuditReport;
  selectedFindingIds: Set<string>;
  fireworksApiKey: string;
  fireworksModel: string;
  onOpenAiBoost: () => void;
}) {
  const connected = fireworksApiKey.trim().length > 0;
  const totals = computeSelectedTotals(report, selectedFindingIds);
  const demoTurns = useMemo(
    () => buildDemoRehearsalTurns(report, selectedFindingIds),
    [report, selectedFindingIds],
  );

  const [messages, setMessages] = useState<RehearsalMessage[]>(() => [
    {
      id: "greeting",
      role: "assistant",
      mode: "greeting",
      content: REHEARSAL_GREETING,
    },
  ]);
  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [rehearsalError, setRehearsalError] = useState<string | null>(null);
  const [demoTurnIndex, setDemoTurnIndex] = useState(0);
  const [consentToSend, setConsentToSend] = useState(false);
  const nextIdRef = useRef(1);
  const bottomRef = useRef<HTMLDivElement>(null);
  const canSend = !connected || consentToSend;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      bottomRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [messages, isSending]);

  const nextId = (prefix: string): string => {
    const id = `${prefix}-${nextIdRef.current}`;
    nextIdRef.current += 1;
    return id;
  };

  const handleRestart = () => {
    setMessages([
      {
        id: "greeting",
        role: "assistant",
        mode: "greeting",
        content: REHEARSAL_GREETING,
      },
    ]);
    setInput("");
    setRehearsalError(null);
    setDemoTurnIndex(0);
    setIsSending(false);
    setConsentToSend(false);
    nextIdRef.current = 1;
  };

  const handleSend = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isSending) {
      return;
    }

    setRehearsalError(null);

    if (connected) {
      if (!consentToSend) {
        setRehearsalError(
          "Check the consent box to allow sending the privacy-minimized rehearsal context to Fireworks AI.",
        );
        return;
      }

      const history: FireworksChatMessage[] = messages
        .filter((message) => message.mode !== "greeting")
        .map((message) => ({
          role: message.role,
          content: message.content,
        }));
      history.push({ role: "user", content: trimmed });

      setIsSending(true);

      try {
        const result = await runBillingDeskTurn(
          history,
          report,
          selectedFindingIds,
          fireworksApiKey,
          fireworksModel,
        );
        const userId = nextId("user");
        const assistantId = nextId("assistant");
        setMessages((current) => [
          ...current,
          {
            id: userId,
            role: "user",
            mode: "live",
            content: trimmed,
          },
          {
            id: assistantId,
            role: "assistant",
            mode: "live",
            content: result.reply,
            latencyMs: result.latencyMs,
            tokensPerSec: result.tokensPerSec,
            model: result.model,
          },
        ]);
        setInput("");
      } catch (error) {
        setRehearsalError(
          error instanceof Error
            ? error.message
            : "Fireworks rehearsal turn failed. Try again or disconnect to use Demo Rehearsal Mode.",
        );
      } finally {
        setIsSending(false);
      }
      return;
    }

    const turn = demoTurns[demoTurnIndex] ?? DEMO_CLOSING_TURN;
    const userId = nextId("user");
    const assistantId = nextId("assistant");
    setMessages((current) => [
      ...current,
      {
        id: userId,
        role: "user",
        mode: "demo",
        content: trimmed,
      },
      {
        id: assistantId,
        role: "assistant",
        mode: "demo",
        content: turn.reply,
        coachingTip: turn.coachingTip,
      },
    ]);
    setDemoTurnIndex((current) => current + 1);
    setInput("");
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void handleSend(input);
  };

  const quickPrompts = useMemo(() => {
    const prompts = [
      `I'm calling to dispute ${formatCents(totals.totalFlaggedOverchargeCents)} in charges on my statement.`,
    ];
    const firstCode = demoTurns.find((turn) => turn.cptCode)?.cptCode;
    if (firstCode) {
      prompts.push(`Can you review the ${firstCode} charge with me?`);
    }
    prompts.push(
      "Please place the disputed amount on a 30-day billing hold and send the itemized UB-04.",
    );
    return prompts;
  }, [demoTurns, totals.totalFlaggedOverchargeCents]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h3 className="font-serif text-2xl font-medium tracking-[-0.02em] text-ink">
            Live billing-desk call rehearsal
          </h3>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-muted">
            {connected
              ? `Practice your selected findings against ${shortModelName(fireworksModel)} in real time. Every reply shows real wall-clock latency and tokens/sec.`
              : "Practice with 3 realistic billing-rep objections tailored to your selected CPT codes, with coaching tips after each turn."}
          </p>
        </div>
        {connected ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-verified/25 bg-verified-soft px-3 py-1.5 text-[11px] font-semibold text-verified lg:self-auto">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Live Fireworks Inference · {shortModelName(fireworksModel)}
          </span>
        ) : (
          <div className="inline-flex shrink-0 flex-wrap items-center gap-1.5 self-start rounded-full border border-amber/30 bg-amber-soft py-1 pl-3 pr-1 text-[11px] font-semibold text-amber lg:self-auto">
            <span
              className="h-1.5 w-1.5 rounded-full bg-amber"
              aria-hidden="true"
            />
            <span>Demo Rehearsal Mode</span>
            <button
              type="button"
              onClick={onOpenAiBoost}
              className="ml-1 rounded-full border border-amber/25 bg-card px-2.5 py-1 text-[10.5px] font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
            >
              Connect Fireworks Key
            </button>
          </div>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]">
        <div className="flex min-w-0 flex-col rounded-2xl border border-rule bg-paper/30 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
              {connected
                ? "Live Fireworks inference · privacy-minimized"
                : "Demo rehearsal · selected findings"}
            </p>
            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-card px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Restart
            </button>
          </div>

          {connected ? (
            <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber/25 bg-amber-soft/45 px-3 py-2.5 text-[11px] leading-5 text-ink-muted">
              <input
                type="checkbox"
                checked={consentToSend}
                onChange={(event) => {
                  setConsentToSend(event.target.checked);
                  if (event.target.checked) setRehearsalError(null);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-rule accent-stamp"
              />
              <span>
                <strong className="font-semibold text-ink">
                  Consent to send selected findings to Fireworks:
                </strong>{" "}
                Your bill stays on this device by default. Enabling optional
                Fireworks AI sends only the selected bill text/findings to
                Fireworks. I agree to send this privacy-minimized rehearsal
                context for live inference.
              </span>
            </label>
          ) : null}

          <div
            aria-live="polite"
            className="mt-3 flex max-h-[28rem] min-h-[18rem] flex-col gap-3 overflow-y-auto pr-1"
          >
            {messages.map((message) => (
              <RehearsalBubble key={message.id} message={message} />
            ))}

            {isSending ? (
              <div className="flex items-end gap-2">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-rule bg-card text-ink-muted">
                  <Headset className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <div className="rounded-2xl rounded-bl-sm border border-rule bg-card px-3.5 py-2.5 text-sm text-ink-muted">
                  <span className="inline-flex items-center gap-2">
                    <LoaderCircle
                      className="h-4 w-4 animate-spin text-stamp"
                      aria-hidden="true"
                    />
                    Billing desk is typing…
                  </span>
                </div>
              </div>
            ) : null}

            <div
              ref={bottomRef}
              className="h-px w-full shrink-0"
              aria-hidden="true"
            />
          </div>

          {rehearsalError ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2.5 rounded-xl border border-stamp/25 bg-stamp-soft px-3.5 py-2.5 text-xs leading-5 text-stamp"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <p>{rehearsalError}</p>
            </div>
          ) : null}

          <form
            onSubmit={handleSubmit}
            className="mt-3 flex flex-col gap-2 border-t border-rule pt-3 sm:flex-row"
          >
            <label htmlFor="rehearsal-input" className="sr-only">
              What you say to the billing desk
            </label>
            <input
              id="rehearsal-input"
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={
                connected
                  ? consentToSend
                    ? "Say something to the billing desk…"
                    : "Check consent above to enable live Fireworks inference…"
                  : "Practice your response to the objection…"
              }
              disabled={isSending || !canSend}
              className={`${INPUT_CLASS} min-w-0 flex-1`}
            />
            <button
              type="submit"
              disabled={isSending || !canSend || input.trim().length === 0}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-ink bg-ink px-4 py-2.5 text-sm font-semibold text-card transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSending ? (
                <LoaderCircle
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              Send
            </button>
          </form>
        </div>

        <aside className="space-y-4">
          <section className="rounded-xl border border-rule bg-paper/45 p-4">
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-muted">
              Quick lines to try
            </h4>
            <div className="mt-2.5 flex flex-col gap-2">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void handleSend(prompt)}
                  disabled={isSending || !canSend}
                  className="rounded-lg border border-rule bg-card px-3 py-2 text-left text-xs leading-5 text-ink transition hover:border-stamp/40 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-amber/25 bg-amber-soft/45 p-4">
            <h4 className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber">
              Coaching tips
            </h4>
            <ul className="mt-2.5 space-y-2.5 text-xs leading-5 text-ink-muted">
              {demoTurns.map((turn) => (
                <li
                  key={turn.id}
                  className="border-t border-amber/20 pt-2.5 first:border-t-0 first:pt-0"
                >
                  <p className="font-semibold text-ink">
                    {turn.cptCode
                      ? `CPT ${turn.cptCode}${turn.serviceDate ? ` · ${turn.serviceDate}` : ""}`
                      : "Call control"}
                  </p>
                  <p className="mt-0.5">{turn.coachingTip}</p>
                </li>
              ))}
            </ul>
          </section>

        </aside>
      </div>
    </div>
  );
}

export function ActionKit({
  report,
  selectedFindingIds,
  fireworksApiKey,
  fireworksModel,
  onOpenAiBoost,
}: ActionKitProps) {
  const initialVisitDate =
    report.items.find((item) => item.serviceDate)?.serviceDate ?? "";

  const [activeTab, setActiveTab] = useState<ActionTab>("letter");
  const [showLetterPreview, setShowLetterPreview] = useState(false);
  const [patientName, setPatientName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [visitDate, setVisitDate] = useState(initialVisitDate);
  const [facilityName, setFacilityName] = useState(report.facilityName);
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    },
    [],
  );

  const totals = computeSelectedTotals(report, selectedFindingIds);
  const selectedFindingCount = report.findings.filter((finding) =>
    selectedFindingIds.has(finding.id),
  ).length;
  const hasSelectedFindings = selectedFindingCount > 0;

  const effectiveFacility = facilityName.trim() || report.facilityName;
  const letterReport = useMemo(
    () =>
      effectiveFacility === report.facilityName
        ? report
        : { ...report, facilityName: effectiveFacility },
    [effectiveFacility, report],
  );

  const letterText = generateDisputeLetter(letterReport, selectedFindingIds, {
    patientName,
    accountNumber,
    visitDate,
  });

  const phoneScript = useMemo(
    () => generatePhoneScript(report, selectedFindingIds),
    [report, selectedFindingIds],
  );

  const receiptJson = useMemo(
    () => buildAuditReceiptJson(report, selectedFindingIds),
    [report, selectedFindingIds],
  );

  const showCopied = (target: CopyTarget) => {
    setCopiedTarget(target);
    setCopyError(null);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedTarget((current) => (current === target ? null : current));
    }, 2200);
  };

  const handleCopy = async (text: string, target: CopyTarget) => {
    if (target === "letter" && !hasSelectedFindings) {
      return;
    }
    const copied = await copyTextToClipboard(text);
    if (copied) {
      showCopied(target);
      return;
    }

    setCopiedTarget(null);
    setCopyError(
      target === "letter"
        ? "Couldn't copy the letter automatically. Select the preview text and copy it manually."
        : "Couldn't copy the JSON automatically. Select the receipt text and copy it manually.",
    );
  };

  const handleDownloadLetter = () => {
    if (!hasSelectedFindings) {
      return;
    }
    downloadTextFile(
      "billdoctor-dispute-letter.txt",
      letterText,
      "text/plain;charset=utf-8",
    );
  };

  const handleDownloadJson = () => {
    downloadTextFile(
      "billdoctor-audit-receipt.json",
      receiptJson,
      "application/json;charset=utf-8",
    );
  };

  const handlePrint = () => {
    if (!hasSelectedFindings) {
      return;
    }
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  const printPortal =
    hasSelectedFindings && typeof document !== "undefined"
      ? createPortal(
          <div id="dispute-letter-print">{letterText}</div>,
          document.body,
        )
      : null;

  const emptySelectionGuard = (message: string) => (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-xl border border-amber/30 bg-amber-soft/60 px-4 py-3.5 text-sm leading-6 text-ink"
    >
      <AlertCircle
        className="mt-0.5 h-4 w-4 shrink-0 text-amber"
        aria-hidden="true"
      />
      <p>{message}</p>
    </div>
  );

  return (
    <>
      <section
        id="action-kit"
        style={{ scrollMarginTop: "calc(var(--bd-header-height, 68px) + 84px)" }}
        className="space-y-5"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-stamp">
              <span className="h-px w-7 bg-stamp" aria-hidden="true" />
              Action Kit
            </p>
            <h2 className="mt-2 font-serif text-3xl font-medium leading-[1.04] tracking-[-0.03em] text-ink sm:text-4xl">
              Turn the audit into a resolution.
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-muted">
              Every tab updates live with your selected findings — currently{" "}
              <span className="mono-tabular font-semibold text-stamp">
                {formatCents(totals.totalFlaggedOverchargeCents)}
              </span>{" "}
              disputed across {selectedFindingCount} of {report.findings.length}{" "}
              findings.
            </p>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-rule bg-card shadow-[0_20px_55px_-38px_rgba(20,25,24,0.45)]">
          <div className="border-b border-rule bg-paper/55 px-2.5 py-2.5 sm:px-3">
            <div
              role="tablist"
              aria-label="Dispute action kit"
              className="grid grid-cols-2 gap-1 rounded-lg border border-rule bg-paper/80 p-1 sm:flex sm:flex-nowrap sm:items-center sm:overflow-x-auto sm:[scrollbar-width:none] sm:[&::-webkit-scrollbar]:hidden"
            >
              {ACTION_TABS.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`action-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`action-panel-${tab.id}`}
                    title={tab.hint}
                    onClick={() => {
                      setActiveTab(tab.id);
                      setCopyError(null);
                    }}
                    className={`inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-2 text-[11px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-stamp/40 sm:w-auto sm:shrink-0 sm:px-2.5 sm:text-xs ${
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
                    <span className="sm:hidden">{tab.shortLabel}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-4 sm:p-6 lg:p-8">
            {/* Dispute Letter */}
            {activeTab === "letter" ? (
              <div
                id="action-panel-letter"
                role="tabpanel"
                aria-labelledby="action-tab-letter"
                className="grid gap-6 xl:grid-cols-[minmax(0,0.72fr)_minmax(0,1.28fr)]"
              >
                <div className="space-y-4">
                  <div className="rounded-xl border border-rule bg-paper/45 p-4 sm:p-5">
                    <h3 className="font-serif text-xl font-medium text-ink">
                      Letter details
                    </h3>
                    <p className="mt-1 text-xs leading-5 text-ink-muted">
                      These fields flow straight into the letter preview and the
                      print-ready copy.
                    </p>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
                      <div>
                        <label
                          htmlFor="letter-patient-name"
                          className="mb-1.5 block text-xs font-semibold text-ink"
                        >
                          Patient Name
                        </label>
                        <input
                          id="letter-patient-name"
                          type="text"
                          value={patientName}
                          onChange={(event) =>
                            setPatientName(event.target.value)
                          }
                          placeholder="Jordan Avery"
                          autoComplete="name"
                          className={INPUT_CLASS}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="letter-account-number"
                          className="mb-1.5 block text-xs font-semibold text-ink"
                        >
                          Account / Invoice #
                        </label>
                        <input
                          id="letter-account-number"
                          type="text"
                          value={accountNumber}
                          onChange={(event) =>
                            setAccountNumber(event.target.value)
                          }
                          placeholder="CR-88421"
                          autoComplete="off"
                          className={`${INPUT_CLASS} mono-tabular`}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="letter-visit-date"
                          className="mb-1.5 block text-xs font-semibold text-ink"
                        >
                          Visit Date
                        </label>
                        <input
                          id="letter-visit-date"
                          type="date"
                          value={visitDate}
                          onChange={(event) =>
                            setVisitDate(event.target.value)
                          }
                          className={`${INPUT_CLASS} mono-tabular`}
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="letter-facility-name"
                          className="mb-1.5 block text-xs font-semibold text-ink"
                        >
                          Facility Name
                        </label>
                        <input
                          id="letter-facility-name"
                          type="text"
                          value={facilityName}
                          onChange={(event) =>
                            setFacilityName(event.target.value)
                          }
                          placeholder={report.facilityName}
                          autoComplete="organization"
                          className={INPUT_CLASS}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(letterText, "letter")}
                      disabled={!hasSelectedFindings}
                      className="inline-flex items-center gap-2 rounded-lg border border-ink bg-ink px-4 py-2.5 text-sm font-semibold text-card transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {copiedTarget === "letter" ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      {copiedTarget === "letter" ? "Copied!" : "Copy Letter"}
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadLetter}
                      disabled={!hasSelectedFindings}
                      className="inline-flex items-center gap-2 rounded-lg border border-rule bg-card px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Download .txt
                    </button>

                    <button
                      type="button"
                      onClick={handlePrint}
                      disabled={!hasSelectedFindings}
                      className="inline-flex items-center gap-2 rounded-lg border border-stamp/30 bg-stamp-soft px-4 py-2.5 text-sm font-semibold text-stamp transition hover:border-stamp/50 hover:bg-stamp-soft/70 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Printer className="h-4 w-4" aria-hidden="true" />
                      Print / Save PDF
                    </button>
                  </div>

                  {!hasSelectedFindings
                    ? emptySelectionGuard(
                        "Select at least one finding in the Audit Ledger to generate a dispute letter. Zero-dollar letters are disabled.",
                      )
                    : null}

                  <div aria-live="polite" className="min-h-0">
                    {copiedTarget === "letter" ? (
                      <p
                        role="status"
                        className="flex items-center gap-2 rounded-lg border border-verified/25 bg-verified-soft px-3 py-2 text-xs font-medium text-verified"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Copied! Letter copied to clipboard.
                      </p>
                    ) : null}
                    {copyError ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-stamp/25 bg-stamp-soft px-3 py-2 text-xs leading-5 text-stamp"
                      >
                        {copyError}
                      </p>
                    ) : null}
                  </div>

                  <div className="rounded-xl border border-rule bg-paper/45 p-4 text-xs leading-5 text-ink-muted">
                    <p className="font-semibold text-ink">Printing tip</p>
                    <p className="mt-1">
                      Print / Save PDF sends only the formal letter to the
                      printer on plain white paper. The app chrome, ledger, and
                      buttons are hidden.
                    </p>
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-serif text-xl font-medium text-ink">
                      Letter preview
                    </h3>
                    {hasSelectedFindings ? (
                      <button
                        type="button"
                        onClick={() =>
                          setShowLetterPreview((current) => !current)
                        }
                        aria-expanded={showLetterPreview}
                        className="rounded-lg border border-rule bg-card px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
                      >
                        {showLetterPreview
                          ? "Hide full letter preview"
                          : "Show full letter preview"}
                      </button>
                    ) : (
                      <span className="mono-tabular text-[11px] text-ink-muted">
                        Awaiting selection
                      </span>
                    )}
                  </div>

                  {!hasSelectedFindings ? (
                    <div className="mt-3 rounded-xl border border-dashed border-rule bg-paper/35 p-6 text-sm leading-6 text-ink-muted">
                      Select at least one finding in the Audit Ledger to build
                      the letter. The preview and export actions stay disabled
                      until a finding is selected.
                    </div>
                  ) : showLetterPreview ? (
                    <div className="mt-3 rounded-xl border border-rule bg-white p-5 shadow-inner sm:p-8">
                      <pre className="whitespace-pre-wrap break-words font-serif text-[14.5px] leading-7 text-ink">
                        {letterText}
                      </pre>
                    </div>
                  ) : (
                    <div className="mt-3 rounded-xl border border-dashed border-rule bg-paper/35 p-6 text-sm leading-6 text-ink-muted">
                      Full letter preview is hidden by default to keep this page
                      short. Use{" "}
                      <strong className="font-semibold text-ink">
                        Show full letter preview
                      </strong>{" "}
                      to read every finding, or copy, download, or print the
                      letter directly.
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {/* 3-Min Phone Script */}
            {activeTab === "phone" ? (
              <div
                id="action-panel-phone"
                role="tabpanel"
                aria-labelledby="action-tab-phone"
              >
                {hasSelectedFindings ? (
                  <PhoneScriptView script={phoneScript} />
                ) : (
                  emptySelectionGuard(
                    "Select at least one finding in the Audit Ledger to generate the 3-minute phone script. Zero-dollar call requests are disabled.",
                  )
                )}
              </div>
            ) : null}

            {/* Audit JSON */}
            {activeTab === "json" ? (
              <div
                id="action-panel-json"
                role="tabpanel"
                aria-labelledby="action-tab-json"
                className="space-y-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="font-serif text-2xl font-medium tracking-[-0.02em] text-ink">
                      Portable audit receipt
                    </h3>
                    <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-muted">
                      Timestamped JSON with the benchmark disclaimer, selected
                      findings, and exact integer-cent totals.
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(receiptJson, "json")}
                      className="inline-flex items-center gap-2 rounded-lg border border-ink bg-ink px-4 py-2.5 text-sm font-semibold text-card transition hover:bg-ink/90"
                    >
                      {copiedTarget === "json" ? (
                        <Check className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4" aria-hidden="true" />
                      )}
                      {copiedTarget === "json" ? "Copied!" : "Copy JSON"}
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadJson}
                      className="inline-flex items-center gap-2 rounded-lg border border-rule bg-card px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Download .json
                    </button>
                  </div>
                </div>

                <div aria-live="polite" className="min-h-0">
                  {copiedTarget === "json" ? (
                    <p
                      role="status"
                      className="flex items-center gap-2 rounded-lg border border-verified/25 bg-verified-soft px-3 py-2 text-xs font-medium text-verified"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      Copied! JSON receipt copied to clipboard.
                    </p>
                  ) : null}
                  {copyError ? (
                    <p
                      role="alert"
                      className="rounded-lg border border-stamp/25 bg-stamp-soft px-3 py-2 text-xs leading-5 text-stamp"
                    >
                      {copyError}
                    </p>
                  ) : null}
                </div>

                <pre className="mono-tabular max-h-[38rem] overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-xl border border-rule bg-ink p-4 text-[12px] leading-5 text-paper sm:p-5">
                  {receiptJson}
                </pre>
              </div>
            ) : null}

            {/* Live Call Rehearsal */}
            {activeTab === "rehearsal" ? (
              <div
                id="action-panel-rehearsal"
                role="tabpanel"
                aria-labelledby="action-tab-rehearsal"
              >
                {hasSelectedFindings ? (
                  <CallRehearsal
                    key={`${report.items.length}:${fireworksApiKey ? "live" : "demo"}:${fireworksModel}:${Array.from(selectedFindingIds).sort().join("|")}`}
                    report={report}
                    selectedFindingIds={selectedFindingIds}
                    fireworksApiKey={fireworksApiKey}
                    fireworksModel={fireworksModel}
                    onOpenAiBoost={onOpenAiBoost}
                  />
                ) : (
                  emptySelectionGuard(
                    "Select at least one finding in the Audit Ledger to start the call rehearsal. Zero-dollar rehearsal prompts are disabled.",
                  )
                )}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {printPortal}
    </>
  );
}
