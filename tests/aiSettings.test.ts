import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getDefaultAiSettings,
  isAiAdvisoryReady,
  loadAiSettings,
  saveAiSettings,
} from "../src/web/aiSettings.ts";

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("Web AI Settings Storage", () => {
  const origWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    const local = makeMemoryStorage();
    const session = makeMemoryStorage();
    (globalThis as { window?: unknown }).window = {
      localStorage: local,
      sessionStorage: session,
    };
  });

  afterEach(() => {
    (globalThis as { window?: unknown }).window = origWindow;
  });

  it("defaults to off/unconfigured and stores BYOK keys in sessionStorage unless opt-in local persistence is enabled", () => {
    const initial = loadAiSettings();
    expect(initial.enabled).toBe(false);
    expect(isAiAdvisoryReady(initial)).toBe(false);

    const sessionOnly = {
      ...getDefaultAiSettings(),
      enabled: true,
      kind: "openai" as const,
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
      apiKey: "sk-session-secret",
      persistKeyInLocalStorage: false,
    };
    expect(saveAiSettings(sessionOnly)).toEqual({ ok: true });
    expect(window.sessionStorage.getItem("clausegraph.aiApiKey.v1")).toBe("sk-session-secret");
    expect(window.localStorage.getItem("clausegraph.aiApiKey.v1")).toBeNull();
    expect(loadAiSettings().apiKey).toBe("sk-session-secret");
    expect(isAiAdvisoryReady(loadAiSettings())).toBe(true);

    // Toggling persistence to localStorage moves the key and wipes sessionStorage
    expect(
      saveAiSettings({ ...sessionOnly, persistKeyInLocalStorage: true })
    ).toEqual({ ok: true });
    expect(window.localStorage.getItem("clausegraph.aiApiKey.v1")).toBe("sk-session-secret");
    expect(window.sessionStorage.getItem("clausegraph.aiApiKey.v1")).toBeNull();

    // Disabling keeps saved provider config intact while marking advisory disabled
    expect(
      saveAiSettings({ ...loadAiSettings(), enabled: false })
    ).toEqual({ ok: true });
    const reloaded = loadAiSettings();
    expect(reloaded.enabled).toBe(false);
    expect(reloaded.apiKey).toBe("sk-session-secret");
    expect(isAiAdvisoryReady(reloaded)).toBe(false);
  });
});
