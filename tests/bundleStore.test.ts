import { afterEach, describe, expect, it } from "vitest";
import { DEMO_BUNDLES } from "../src/core/demoBundles.ts";
import {
  deleteCustomBundle,
  loadAllCustomBundles,
  normalizeStoredBundle,
  saveCustomBundle,
} from "../src/web/bundleStore.ts";

interface MockEnvOptions {
  legacyStorage?: string | null;
  throwLocalStorage?: boolean;
  abortWrites?: boolean;
}

function installMockBrowserStorage(opts: MockEnvOptions = {}) {
  const storeMap = new Map<string, unknown>();
  const lsMap = new Map<string, string>();
  if (opts.legacyStorage !== undefined && opts.legacyStorage !== null) {
    lsMap.set("clausegraph.customBundles.v1", opts.legacyStorage);
  }
  let closeCount = 0;

  const mockIndexedDB = {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => ({}),
          close: () => {
            closeCount += 1;
          },
          transaction: (_name: string, mode: string) => {
            const tx: Record<string, unknown> = { error: null };
            const objectStore = () => ({
              put: (val: { id: string }) => {
                if (opts.abortWrites && mode === "readwrite") {
                  tx.error = new Error("QuotaExceededError");
                  queueMicrotask(() => (tx.onabort as (() => void) | undefined)?.());
                  return;
                }
                storeMap.set(val.id, structuredClone(val));
                queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
              },
              delete: (id: string) => {
                storeMap.delete(id);
                queueMicrotask(() => (tx.oncomplete as (() => void) | undefined)?.());
              },
              getAll: () => {
                const getReq: Record<string, unknown> = {};
                queueMicrotask(() => {
                  getReq.result = Array.from(storeMap.values());
                  (getReq.onsuccess as (() => void) | undefined)?.();
                });
                return getReq;
              },
            });
            tx.objectStore = objectStore;
            return tx;
          },
        };
        req.result = db;
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };

  const mockLocalStorage = {
    getItem: (key: string) => {
      if (opts.throwLocalStorage) throw new Error("SecurityError");
      return lsMap.get(key) ?? null;
    },
    setItem: (key: string, val: string) => {
      if (opts.throwLocalStorage) throw new Error("SecurityError");
      lsMap.set(key, val);
    },
    removeItem: (key: string) => {
      if (opts.throwLocalStorage) throw new Error("SecurityError");
      lsMap.delete(key);
    },
  };

  (globalThis as unknown as { window?: unknown }).window = {
    indexedDB: mockIndexedDB,
    localStorage: mockLocalStorage,
  };

  return {
    storeMap,
    lsMap,
    getCloseCount: () => closeCount,
  };
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe("IndexedDB bundleStore", () => {
  it("saves bundles without embeddings, loads them back, deletes cleanly, and closes db", async () => {
    const env = installMockBrowserStorage();
    const bundle = { ...DEMO_BUNDLES[0].build(), id: "upload-1" };

    const saveRes = await saveCustomBundle(bundle);
    expect(saveRes.ok).toBe(true);
    const rawSaved = env.storeMap.get("upload-1") as { clauses: Array<{ embedding?: unknown }> };
    expect(rawSaved.clauses[0].embedding).toBeUndefined();

    const loaded = await loadAllCustomBundles();
    expect(loaded.map((b) => b.id)).toEqual(["upload-1"]);

    const delRes = await deleteCustomBundle("upload-1");
    expect(delRes.ok).toBe(true);
    expect(await loadAllCustomBundles()).toEqual([]);
    expect(env.getCloseCount()).toBe(4);
  });

  it("migrates valid legacy localStorage deals, skips malformed items, and clears legacy key", async () => {
    const valid = { ...DEMO_BUNDLES[0].build(), id: "legacy-1" };
    const malformed = { id: "bad-1", documents: [] }; // missing clauses array
    const env = installMockBrowserStorage({
      legacyStorage: JSON.stringify([valid, malformed]),
    });

    const loaded = await loadAllCustomBundles();
    expect(loaded.map((b) => b.id)).toEqual(["legacy-1"]);
    expect(env.lsMap.has("clausegraph.customBundles.v1")).toBe(false);
  });

  it("handles localStorage SecurityError and transaction aborts without leaking db handles", async () => {
    const env = installMockBrowserStorage({ throwLocalStorage: true, abortWrites: true });
    const bundle = { ...DEMO_BUNDLES[0].build(), id: "upload-2" };

    const saveRes = await saveCustomBundle(bundle);
    expect(saveRes.ok).toBe(false);
    expect(saveRes.error).toMatch(/QuotaExceededError/i);

    const loaded = await loadAllCustomBundles();
    expect(loaded).toEqual([]);
    expect(env.getCloseCount()).toBe(2);
  });

  it("normalizes partial stored bundles with safe empty array defaults", () => {
    const normalized = normalizeStoredBundle({
      id: "partial-1",
      documents: [],
      clauses: [],
    });
    expect(normalized).not.toBeNull();
    expect(normalized?.definedTerms).toEqual([]);
    expect(normalized?.citations).toEqual([]);
    expect(normalized?.amendments).toEqual([]);
    expect(normalizeStoredBundle({ id: "bad", documents: [] })).toBeNull();
  });
});
