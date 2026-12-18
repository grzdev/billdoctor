import { useEffect, useState } from "react";
import { LockKeyhole, Sparkles } from "lucide-react";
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
  "w-full rounded-lg border border-rule bg-card px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted/55 transition focus:border-stamp/50 focus:outline-none focus:ring-2 focus:ring-stamp/15";

/**
 * Fireworks Open-Weight connection form, rendered inside the AI Boost modal.
 * The API key lives only in parent React state + tab sessionStorage.
 */
export function FireworksBoostBar({
  apiKey,
  model,
  onConnect,
  onDisconnect,
}: FireworksBoostBarProps) {
  const isConnected = apiKey.trim().length > 0;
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
    setDraftModelChoice(isPreset ? model : FIREWORKS_CUSTOM_MODEL_VALUE);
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
    setShowKey(false);
  };

  const handleDisconnect = () => {
    onDisconnect();
    setDraftKey("");
    setShowKey(false);
  };

  return (
    <div className="space-y-5">
      <div
        className={`flex items-start gap-3 rounded-xl border p-3.5 ${
          isConnected
            ? "border-verified/25 bg-verified-soft/70"
            : "border-amber/25 bg-amber-soft/55"
        }`}
      >
        <span
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
            isConnected
              ? "border-verified/20 bg-card/70 text-verified"
              : "border-amber/25 bg-card/70 text-amber"
          }`}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <span
              className={`h-2 w-2 rounded-full ${
                isConnected ? "bg-verified" : "bg-amber"
              }`}
              aria-hidden="true"
            />
            {isConnected
              ? "Fireworks Open-Weight Connected"
              : "Local Deterministic Mode"}
          </p>
          <p className="mt-1 text-xs leading-5 text-ink-muted">
            {isConnected
              ? `Live extraction and call rehearsal are enabled with ${shortModelName(model)}.`
              : "No API key connected. Local PDF/CSV/text parsers and Demo Rehearsal Mode are active."}
          </p>
        </div>
      </div>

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
        <p className="mt-1.5 text-[11px] leading-5 text-ink-muted">
          Default: Llama 3.3 70B Instruct. Choose DeepSeek V3.1 or any custom
          Fireworks model ID.
        </p>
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
      ) : null}

      <div className="flex items-start gap-2 rounded-lg border border-rule bg-paper/45 p-3 text-[11px] leading-5 text-ink-muted">
        <LockKeyhole
          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-verified"
          aria-hidden="true"
        />
        <div className="space-y-1">
          <p className="font-semibold text-ink">
            Your bill stays on this device by default. Enabling optional
            Fireworks AI sends only the selected bill text/findings to
            Fireworks.
          </p>
          <p>
            Key stays in React state and this tab&apos;s sessionStorage, and is
            sent only to api.fireworks.ai. It is never hardcoded or sent
            anywhere else.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-4">
        {isConnected ? (
          <button
            type="button"
            onClick={handleDisconnect}
            className="rounded-lg border border-stamp/30 bg-stamp-soft px-3.5 py-2 text-xs font-semibold text-stamp transition hover:border-stamp/50 hover:bg-stamp-soft/70"
          >
            Disconnect
          </button>
        ) : null}
        <button
          type="button"
          onClick={handleConnect}
          disabled={!canConnect}
          className="inline-flex items-center gap-1.5 rounded-lg border border-ink bg-ink px-4 py-2 text-xs font-semibold text-card transition hover:bg-ink/90 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {isConnected ? "Update connection" : "Connect Fireworks"}
        </button>
      </div>
    </div>
  );
}
