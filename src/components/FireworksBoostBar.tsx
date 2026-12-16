import { useEffect, useState } from "react";
import { ChevronDown, LockKeyhole, Sparkles } from "lucide-react";
import {
  FIREWORKS_CUSTOM_MODEL_VALUE,
  FIREWORKS_MODEL_OPTIONS,
  shortModelName,
} from "../lib/fireworksClient";

interface FireworksBoostBarProps {
  apiKey: string;
  model: string;
  onConnect: (apiKey: string, model: string) => void;
  onDisconnect: () => void;
}

const FIELD_CLASS =
  "w-full rounded-lg border border-rule bg-card px-3 py-2 text-sm text-ink placeholder:text-ink-muted/55 transition focus:border-stamp/50 focus:outline-none focus:ring-2 focus:ring-stamp/15";

export function FireworksBoostBar({
  apiKey,
  model,
  onConnect,
  onDisconnect,
}: FireworksBoostBarProps) {
  const isConnected = apiKey.trim().length > 0;
  const [isOpen, setIsOpen] = useState(false);
  const [draftKey, setDraftKey] = useState(apiKey);
  const [showKey, setShowKey] = useState(false);
  const [draftModelChoice, setDraftModelChoice] = useState<string>(() =>
    FIREWORKS_MODEL_OPTIONS.some((option) => option.id === model)
      ? model
      : FIREWORKS_CUSTOM_MODEL_VALUE,
  );
  const [draftCustomModel, setDraftCustomModel] = useState(() =>
    FIREWORKS_MODEL_OPTIONS.some((option) => option.id === model) ? "" : model,
  );

  useEffect(() => {
    setDraftKey(apiKey);
    const isPreset = FIREWORKS_MODEL_OPTIONS.some(
      (option) => option.id === model,
    );
    setDraftModelChoice(
      isPreset ? model : FIREWORKS_CUSTOM_MODEL_VALUE,
    );
    setDraftCustomModel(isPreset ? "" : model);
  }, [apiKey, model]);

  const resolvedModel =
    draftModelChoice === FIREWORKS_CUSTOM_MODEL_VALUE
      ? draftCustomModel.trim()
      : draftModelChoice;
  const canConnect = draftKey.trim().length > 0 && resolvedModel.length > 0;

  const handleConnect = () => {
    if (!canConnect) {
      return;
    }
    const trimmedKey = draftKey.trim();
    onConnect(trimmedKey, resolvedModel);
    setDraftKey(trimmedKey);
    setIsOpen(false);
  };

  const handleDisconnect = () => {
    onDisconnect();
    setDraftKey("");
    setIsOpen(false);
  };

  return (
    <div
      className={`rounded-xl border px-3 py-2.5 transition sm:px-4 ${
        isConnected
          ? "border-verified/30 bg-verified-soft/60"
          : "border-rule bg-card/80"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
            isConnected
              ? "border-verified/20 bg-card/70 text-verified"
              : "border-rule bg-paper/70 text-stamp"
          }`}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>

        <button
          type="button"
          onClick={() => setIsOpen((current) => !current)}
          aria-expanded={isOpen}
          aria-controls="fireworks-boost-panel"
          className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-left"
        >
          <span className="text-sm font-semibold text-ink">
            Fireworks AI Boost
          </span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] ${
              isConnected
                ? "border-verified/25 bg-card/75 text-verified"
                : "border-rule bg-paper/70 text-ink-muted"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isConnected ? "bg-verified" : "bg-amber"
              }`}
              aria-hidden="true"
            />
            {isConnected
              ? "Fireworks Open-Weight Connected"
              : "Local Deterministic Mode"}
          </span>
          {isConnected ? (
            <span className="mono-tabular hidden max-w-[16rem] truncate text-[11px] text-ink-muted sm:inline">
              {shortModelName(model)}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => setIsOpen((current) => !current)}
          aria-expanded={isOpen}
          aria-controls="fireworks-boost-panel"
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rule bg-card px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:border-stamp/40 hover:bg-paper"
        >
          {isOpen ? "Hide" : isConnected ? "Manage" : "Connect"}
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${
              isOpen ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {isOpen ? (
        <div
          id="fireworks-boost-panel"
          className="mt-3 border-t border-rule/70 pt-3"
        >
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.9fr)_minmax(0,1fr)]">
            <div>
              <label
                htmlFor="fireworks-api-key"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Fireworks API key
              </label>
              <div className="relative">
                <input
                  id="fireworks-api-key"
                  type={showKey ? "text" : "password"}
                  value={draftKey}
                  onChange={(event) => setDraftKey(event.target.value)}
                  placeholder="fw_..."
                  autoComplete="off"
                  spellCheck={false}
                  className={`${FIELD_CLASS} mono-tabular pr-16`}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((current) => !current)}
                  className="absolute inset-y-0 right-2 my-auto h-7 rounded-md px-2 text-[11px] font-semibold text-ink-muted transition hover:bg-paper hover:text-ink"
                >
                  {showKey ? "Hide" : "Show"}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="fireworks-model"
                className="mb-1.5 block text-xs font-semibold text-ink"
              >
                Open-weight model
              </label>
              <select
                id="fireworks-model"
                value={draftModelChoice}
                onChange={(event) => setDraftModelChoice(event.target.value)}
                className={FIELD_CLASS}
              >
                {FIREWORKS_MODEL_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
                <option value={FIREWORKS_CUSTOM_MODEL_VALUE}>
                  Custom Fireworks model ID…
                </option>
              </select>
            </div>

            {draftModelChoice === FIREWORKS_CUSTOM_MODEL_VALUE ? (
              <div>
                <label
                  htmlFor="fireworks-custom-model"
                  className="mb-1.5 block text-xs font-semibold text-ink"
                >
                  Custom model ID
                </label>
                <input
                  id="fireworks-custom-model"
                  type="text"
                  value={draftCustomModel}
                  onChange={(event) => setDraftCustomModel(event.target.value)}
                  placeholder="accounts/fireworks/models/..."
                  autoComplete="off"
                  spellCheck={false}
                  className={`${FIELD_CLASS} mono-tabular text-[12px]`}
                />
              </div>
            ) : (
              <div className="flex items-end">
                <p className="text-xs leading-5 text-ink-muted">
                  Default: Llama 3.3 70B Instruct. Choose DeepSeek V3.1 or any
                  Fireworks model ID for messy-bill extraction and live call
                  rehearsal.
                </p>
              </div>
            )}
          </div>

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-1.5 text-[11px] leading-5 text-ink-muted">
              <LockKeyhole
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-verified"
                aria-hidden="true"
              />
              Key stays in React state and this tab&apos;s sessionStorage, and
              is sent only to api.fireworks.ai. It is never hardcoded or sent
              anywhere else.
            </p>

            <div className="flex shrink-0 flex-wrap gap-2">
              {isConnected ? (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="rounded-lg border border-stamp/30 bg-stamp-soft px-3 py-2 text-xs font-semibold text-stamp transition hover:border-stamp/50 hover:bg-stamp-soft/70"
                >
                  Disconnect
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleConnect}
                disabled={!canConnect}
                className="inline-flex items-center gap-1.5 rounded-lg border border-ink bg-ink px-3 py-2 text-xs font-semibold text-card transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {isConnected ? "Update connection" : "Connect Fireworks"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
