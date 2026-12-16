import { useEffect, useRef } from "react";
import { Plus, ShieldCheck } from "lucide-react";

interface HeaderProps {
  hasAudit: boolean;
  onNewBill: () => void;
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

export function Header({ hasAudit, onNewBill }: HeaderProps) {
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
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <BrandStamp className="h-11 w-11 shrink-0" />
          <div>
            <div className="flex items-baseline gap-2">
              <span className="font-serif text-2xl font-semibold leading-none tracking-[-0.03em] text-ink">
                BillDoctor
              </span>
              <span className="hidden text-[10px] font-semibold uppercase tracking-[0.22em] text-stamp sm:inline">
                Red-Pen Audit
              </span>
            </div>
            <p className="mt-1 hidden max-w-md font-serif text-sm italic leading-snug text-ink-muted sm:block">
              Hospital bills are written in code. Read yours in red ink.
            </p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-verified/25 bg-verified-soft px-2.5 py-1.5 text-[11px] font-semibold text-verified sm:px-3 sm:text-xs">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            100% Local in Browser
          </span>

          {hasAudit ? (
            <button
              type="button"
              onClick={onNewBill}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink bg-ink px-3 py-2 text-xs font-semibold text-card transition hover:bg-ink/90 sm:text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New Bill
            </button>
          ) : null}
        </div>
      </div>
    </header>
  );
}
