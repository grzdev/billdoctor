import { useEffect, useRef } from "react";
import { Plus, ShieldCheck } from "lucide-react";
import { shortModelName } from "../lib/fireworksClient";

interface HeaderProps {
  hasAudit: boolean;
  onNewBill: () => void;
  onBrandClick: () => void;
  fireworksConnected: boolean;
  fireworksModel: string;
  onOpenAiBoost: () => void;
}

export function BrandStamp({
  className = "h-11 w-11",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="BillDoctor red stamp"
    >
      <g transform="rotate(-7 32 32)">
        <circle
          cx="32"
          cy="32"
          r="27"
          fill="#FFFDF9"
          stroke="#C8372D"
          strokeWidth="3.4"
        />
        <circle
          cx="32"
          cy="32"
          r="22"
          fill="none"
          stroke="#C8372D"
          strokeWidth="1.2"
          strokeDasharray="2.6 2.4"
        />
        <text
          x="32"
          y="40"
          textAnchor="middle"
          fontFamily="Georgia, 'Times New Roman', serif"
          fontWeight="700"
          fontSize="22"
          letterSpacing="-0.8"
          fill="#C8372D"
        >
          BD
        </text>
      </g>
    </svg>
  );
}

export function Header({
  hasAudit,
  onNewBill,
  onBrandClick,
  fireworksConnected,
  fireworksModel,
  onOpenAiBoost,
}: HeaderProps) {
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = headerRef.current;
    if (!element) {
      return;
    }

    const updateHeaderHeight = () => {
      document.documentElement.style.setProperty(
        "--bd-header-height",
        `${Math.ceil(element.getBoundingClientRect().height)}px`,
      );
    };

    updateHeaderHeight();
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateHeaderHeight)
        : null;
    observer?.observe(element);
    window.addEventListener("resize", updateHeaderHeight);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateHeaderHeight);
    };
  }, [hasAudit]);

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-40 border-b border-rule/90 bg-paper/95 backdrop-blur-sm print:hidden"
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-1.5 px-3 py-2 sm:gap-3 sm:px-6 sm:py-3 lg:px-8">
        <button
          type="button"
          onClick={onBrandClick}
          aria-label="BillDoctor — return to landing screen"
          className="flex min-w-0 shrink items-center gap-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-stamp/40 sm:gap-2.5"
        >
          <BrandStamp className="h-6 w-6 shrink-0 sm:h-10 sm:w-10" />
          <span className="min-w-0">
            <span className="flex items-baseline gap-2">
              <span className="whitespace-nowrap font-serif text-[15px] font-semibold leading-none tracking-[-0.03em] text-ink sm:text-2xl">
                BillDoctor
              </span>
              <span className="hidden text-[10px] font-semibold uppercase tracking-[0.22em] text-stamp sm:inline">
                Red-Pen Audit
              </span>
            </span>
            <span className="mt-1 hidden max-w-md font-serif text-sm italic leading-snug text-ink-muted lg:block">
              Hospital bills are written in code. Read yours in red ink.
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onOpenAiBoost}
            aria-haspopup="dialog"
            aria-label={
              fireworksConnected
                ? `Open AI Boost settings — live with ${shortModelName(fireworksModel)}`
                : "Open Fireworks AI Boost settings — local mode"
            }
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-1 text-[10px] font-semibold sm:gap-1.5 sm:px-2.5 sm:py-1.5 sm:text-[11px] ${
              fireworksConnected
                ? "border-verified/30 bg-verified-soft text-verified hover:border-verified/50"
                : "border-amber/30 bg-amber-soft text-amber hover:border-amber/50"
            }`}
          >
            <span aria-hidden="true" className="text-[11px] leading-none">
              ✦
            </span>
            <span className="hidden min-[375px]:inline">
              AI Boost · {fireworksConnected ? "Live" : "Local"}
            </span>
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                fireworksConnected ? "bg-verified" : "bg-amber"
              }`}
              style={{ width: 6, height: 6 }}
              aria-hidden="true"
            />
            {fireworksConnected ? (
              <span className="mono-tabular hidden max-w-[11rem] truncate text-[10px] font-medium text-verified/85 lg:inline">
                · {shortModelName(fireworksModel)}
              </span>
            ) : null}
          </button>

          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-verified/25 bg-verified-soft px-1.5 py-1 text-[10px] font-semibold text-verified sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs">
            <ShieldCheck
              className="h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5"
              aria-hidden="true"
            />
            <span className="sm:hidden">100% Local</span>
            <span className="hidden sm:inline">100% Local in Browser</span>
          </span>

          {hasAudit ? (
            <button
              type="button"
              onClick={onNewBill}
              aria-label="New Bill"
              title="New Bill"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-ink bg-ink text-xs font-semibold text-card transition hover:bg-ink/90 sm:h-auto sm:w-auto sm:px-3 sm:py-2 sm:text-sm"
            >
              <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
              <span className="hidden sm:inline">New Bill</span>
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
