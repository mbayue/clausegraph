import {
  PROVIDER_PRESETS,
  isProviderConfigured,
  type AdvisoryProviderConfig,
  type AdvisoryProviderKind,
} from "../core/ai/advisory.ts";

const CONFIG_STORAGE_KEY = "clausegraph.aiConfig.v1";
const KEY_STORAGE_KEY = "clausegraph.aiApiKey.v1";

export interface StoredAiSettings extends AdvisoryProviderConfig {
  enabled: boolean;
  persistKeyInLocalStorage: boolean;
}

export function getDefaultAiSettings(): StoredAiSettings {
  return {
    enabled: false,
    kind: "ollama",
    baseUrl: PROVIDER_PRESETS.ollama.defaultBaseUrl,
    model: PROVIDER_PRESETS.ollama.defaultModel,
    apiKey: "",
    persistKeyInLocalStorage: false,
  };
}

export function loadAiSettings(): StoredAiSettings {
  const defaults = getDefaultAiSettings();
  if (typeof window === "undefined") return defaults;

  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StoredAiSettings>;
    const validKind: AdvisoryProviderKind =
      parsed.kind && parsed.kind in PROVIDER_PRESETS ? parsed.kind : "ollama";
    const persistKey = Boolean(parsed.persistKeyInLocalStorage);

    let apiKey = "";
    try {
      apiKey =
        (persistKey
          ? window.localStorage.getItem(KEY_STORAGE_KEY)
          : window.sessionStorage.getItem(KEY_STORAGE_KEY)) ?? "";
    } catch {
      apiKey = "";
    }

    return {
      enabled: Boolean(parsed.enabled),
      kind: validKind,
      baseUrl:
        typeof parsed.baseUrl === "string" && parsed.baseUrl.trim()
          ? parsed.baseUrl
          : PROVIDER_PRESETS[validKind].defaultBaseUrl,
      model:
        typeof parsed.model === "string"
          ? parsed.model
          : PROVIDER_PRESETS[validKind].defaultModel,
      apiKey,
      persistKeyInLocalStorage: persistKey,
    };
  } catch {
    return defaults;
  }
}

export function saveAiSettings(settings: StoredAiSettings): { ok: boolean; error?: string } {
  if (typeof window === "undefined") return { ok: true };
  try {
    const meta = {
      enabled: settings.enabled,
      kind: settings.kind,
      baseUrl: settings.baseUrl.trim(),
      model: settings.model.trim(),
      persistKeyInLocalStorage: settings.persistKeyInLocalStorage,
    };
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(meta));

    const cleanKey = (settings.apiKey ?? "").trim();
    if (settings.persistKeyInLocalStorage) {
      try {
        window.sessionStorage.removeItem(KEY_STORAGE_KEY);
      } catch {
        // ignore secondary cleanup failure
      }
      if (cleanKey) {
        window.localStorage.setItem(KEY_STORAGE_KEY, cleanKey);
      } else {
        window.localStorage.removeItem(KEY_STORAGE_KEY);
      }
    } else {
      try {
        window.localStorage.removeItem(KEY_STORAGE_KEY);
      } catch {
        // ignore secondary cleanup failure
      }
      if (cleanKey) {
        window.sessionStorage.setItem(KEY_STORAGE_KEY, cleanKey);
      } else {
        window.sessionStorage.removeItem(KEY_STORAGE_KEY);
      }
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to save AI settings.",
    };
  }
}

export function isAiAdvisoryReady(settings: StoredAiSettings): boolean {
  return settings.enabled && isProviderConfigured(settings);
}
