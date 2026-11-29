import { useEffect, useRef, useState } from "react";
import { ShieldAlert, ShieldCheck, X } from "lucide-react";
import {
  PROVIDER_PRESETS,
  getProviderHostname,
  isLocalProviderUrl,
  isProviderConfigured,
  validateProviderUrl,
  type AdvisoryProviderKind,
} from "../../core/ai/advisory.ts";
import type { StoredAiSettings } from "../aiSettings.ts";
import { CustomSelect, type CustomSelectOption } from "./CustomSelect.tsx";

interface AiSettingsModalProps {
  open: boolean;
  settings: StoredAiSettings;
  fallbackFocusTarget?: () => HTMLElement | null;
  onSave: (next: StoredAiSettings) => void;
  onClose: () => void;
}

const PROVIDER_ORDER: AdvisoryProviderKind[] = [
  "ollama",
  "anthropic",
  "openai",
  "gemini",
  "openrouter",
  "custom",
];

const PROVIDER_OPTIONS: CustomSelectOption[] = [
  { value: "ollama", label: "Local Ollama", hint: "Private" },
  { value: "anthropic", label: "Anthropic Claude", hint: "BYOK" },
  { value: "openai", label: "OpenAI", hint: "BYOK" },
  { value: "gemini", label: "Google Gemini", hint: "BYOK" },
  { value: "openrouter", label: "OpenRouter", hint: "BYOK" },
  { value: "custom", label: "Custom endpoint", hint: "OpenAI-compatible" },
];

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
  ].join(",");
  return Array.from(container.querySelectorAll<HTMLElement>(selector));
}

export function AiSettingsModal({
  open,
  settings,
  fallbackFocusTarget,
  onSave,
  onClose,
}: AiSettingsModalProps) {
  const [draft, setDraft] = useState<StoredAiSettings>(settings);
  const [validationError, setValidationError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const fallbackFocusTargetRef = useRef(fallbackFocusTarget);
  fallbackFocusTargetRef.current = fallbackFocusTarget;

  useEffect(() => {
    if (!open) {
      if (!wasOpenRef.current) return;
      wasOpenRef.current = false;
      const targetResolver = fallbackFocusTargetRef.current;
      const rafId = window.requestAnimationFrame(() => {
        const target = previousFocusRef.current?.isConnected
          ? previousFocusRef.current
          : targetResolver?.() ?? null;
        target?.focus();
        previousFocusRef.current = null;
      });
      return () => {
        window.cancelAnimationFrame(rafId);
      };
    }

    wasOpenRef.current = true;
    setDraft(settingsRef.current);
    setValidationError(null);
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const rafId = window.requestAnimationFrame(() => {
      if (!dialogRef.current) return;
      getFocusableElements(dialogRef.current)[0]?.focus();
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (!active || !focusables.includes(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isLocal = isLocalProviderUrl(draft.baseUrl);
  const hostname = getProviderHostname(draft.baseUrl);
  const preset = PROVIDER_PRESETS[draft.kind];
  const showApiKeyField = draft.kind !== "ollama" || !isLocal;

  const handleSelectKind = (kind: AdvisoryProviderKind) => {
    const nextPreset = PROVIDER_PRESETS[kind];
    setValidationError(null);
    setDraft((prev) => ({
      ...prev,
      kind,
      baseUrl: nextPreset.defaultBaseUrl,
      model: nextPreset.defaultModel || prev.model,
    }));
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const candidate: StoredAiSettings = {
      ...draft,
      enabled: true,
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
      apiKey: (draft.apiKey ?? "").trim(),
    };
    const urlCheck = validateProviderUrl(candidate.baseUrl);
    if (!urlCheck.valid) {
      setValidationError(
        urlCheck.error ?? "Enter a valid provider URL (https:// required for remote providers)."
      );
      return;
    }
    if (!candidate.model) {
      setValidationError("Enter a model identifier (for example llama3.2 or gpt-4o-mini).");
      return;
    }
    if (!urlCheck.isLocal && !candidate.apiKey) {
      setValidationError(
        `Enter an API key for external provider ${urlCheck.hostname ?? ""}.`
      );
      return;
    }
    onSave(candidate);
    onClose();
  };

  const handleDisable = () => {
    onSave({ ...settings, enabled: false });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-settings-title"
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto overscroll-contain rounded-xl border border-[#DCE3EC] bg-white shadow-xl"
      >
        <div className="px-5 py-4 border-b border-[#DCE3EC] flex items-center justify-between gap-3">
          <div>
            <h2
              id="ai-settings-title"
              className="text-[16px] font-semibold text-[#0F172A] text-balance"
            >
              Optional AI advisory settings
            </h2>
            <p className="mt-0.5 text-[13px] text-[#475569]">
              Graph Traps stay 100% deterministic. AI only drafts plain-English
              advisories for selected Traps.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI settings"
            className="p-1.5 rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#F6F8FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSave} noValidate className="p-5 space-y-4">
          {isLocal ? (
            <div className="border-l-2 border-[#15803D] bg-[#F0FDF4]/70 pl-3.5 pr-3 py-2.5 flex items-start gap-2.5 text-[13px] text-[#166534]">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="font-semibold">
                  100% local: clauses never leave this machine.
                </div>
                <p className="mt-0.5 text-[13px] text-[#15803D]">
                  {draft.kind === "ollama" ? (
                    <>
                      If your browser blocks requests to localhost Ollama, start Ollama
                      with <code className="font-mono-code">OLLAMA_ORIGINS=*</code>.
                    </>
                  ) : (
                    <>Requests are sent only to local endpoint {hostname ?? "localhost"}.</>
                  )}
                </p>
              </div>
            </div>
          ) : (
            <div className="border-l-2 border-[#B45309] bg-[#FFFBEB]/80 pl-3.5 pr-3 py-2.5 flex items-start gap-2.5 text-[13px] text-[#92400E]">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <div className="font-semibold">
                  External BYOK (HTTPS): sends only the selected Trap’s involved
                  Clauses to {hostname ?? "external host"}.
                </div>
                <p className="mt-0.5 text-[13px] text-[#B45309]">
                  Unrelated Clauses in your Contract Bundle are never sent. API keys
                  default to session storage and clear when the tab closes.
                </p>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <span
              id="ai-provider-label"
              onClick={() => document.getElementById("ai-provider-combobox")?.focus()}
              className="block text-[13px] font-medium text-[#0F172A] cursor-pointer"
            >
              Provider
            </span>
            <CustomSelect
              id="ai-provider-combobox"
              name="aiProvider"
              ariaLabelledBy="ai-provider-label"
              value={
                PROVIDER_ORDER.includes(draft.kind) ? draft.kind : "ollama"
              }
              options={PROVIDER_OPTIONS}
              onChange={(val) =>
                handleSelectKind(val as AdvisoryProviderKind)
              }
              buttonClassName="w-full px-3 py-2 font-medium"
            />
          </div>

          <label className="block">
            <span className="text-[13px] font-medium text-[#0F172A]">
              {draft.kind === "anthropic"
                ? "Base URL (Anthropic Messages API)"
                : "Base URL (OpenAI-compatible)"}
            </span>
            <input
              name="aiBaseUrl"
              type="url"
              autoComplete="off"
              spellCheck={false}
              value={draft.baseUrl}
              onChange={(e) => {
                setValidationError(null);
                setDraft((prev) => ({ ...prev, baseUrl: e.target.value }));
              }}
              placeholder={`${preset.defaultBaseUrl}…`}
              className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono-code text-[13px] text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
            />
          </label>

          <label className="block">
            <span className="text-[13px] font-medium text-[#0F172A]">
              Model name
            </span>
            <input
              name="aiModel"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={draft.model}
              onChange={(e) => {
                setValidationError(null);
                setDraft((prev) => ({ ...prev, model: e.target.value }));
              }}
              placeholder={preset.defaultModel || "gpt-4o-mini…"}
              className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono-code text-[13px] text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
            />
          </label>

          {showApiKeyField && (
            <div className="space-y-2.5">
              <label className="block">
                <span className="text-[13px] font-medium text-[#0F172A]">
                  API key {isLocal ? "(optional for localhost)" : "(required)"}
                </span>
                <input
                  name="aiApiKey"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={draft.apiKey ?? ""}
                  onChange={(e) => {
                    setValidationError(null);
                    setDraft((prev) => ({ ...prev, apiKey: e.target.value }));
                  }}
                  placeholder="sk-…"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono-code text-[13px] text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
                />
              </label>

              <label className="inline-flex items-center gap-2 text-[13px] text-[#475569] cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.persistKeyInLocalStorage}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      persistKeyInLocalStorage: e.target.checked,
                    }))
                  }
                  className="rounded border-[#CBD5E1] text-[#1D4ED8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
                />
                Remember API key in local storage on this device
              </label>
            </div>
          )}

          {validationError && (
            <div
              role="alert"
              aria-live="polite"
              className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#B91C1C]"
            >
              {validationError}
            </div>
          )}

          <div className="pt-3 border-t border-[#DCE3EC] flex flex-wrap items-center justify-between gap-3">
            {settings.enabled ? (
              <button
                type="button"
                onClick={handleDisable}
                className="text-[13px] font-medium text-[#475569] hover:text-[#B91C1C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40 smooth-interactive rounded px-2 py-1 cursor-pointer"
              >
                Disable AI advisory
              </button>
            ) : (
              <span className="text-[13px] text-[#475569]">
                {isProviderConfigured(draft) ? "Ready to save" : "Off until saved"}
              </span>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="text-[13px] font-medium px-3 py-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F6F8FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="text-[13px] font-semibold px-3.5 py-1.5 rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 smooth-interactive cursor-pointer"
              >
                Save & enable
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
