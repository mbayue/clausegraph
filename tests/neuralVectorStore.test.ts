import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { NEURAL_EMBEDDING_DIM } from "../src/core/embedder.ts";
import { loadNeuralVectors, saveNeuralVectors } from "../src/web/neuralVectorStore.ts";

interface MockVectorEnvOptions {
  openError?: boolean;
  abortTx?: boolean;
  txError?: boolean;
  omitIndexedDB?: boolean;
  hasInitialStore?: boolean;
}

function installMockNeuralIndexedDB(opts: MockVectorEnvOptions = {}) {
  const storeMap = new Map<string, unknown>();
  const createdStores: string[] = [];
  let hasStore = opts.hasInitialStore ?? false;
  let closeCount = 0;
  let upgradeCount = 0;

  if (opts.omitIndexedDB) {
    (globalThis as unknown as { window?: unknown }).window = {};
    return { storeMap, createdStores, getCloseCount: () => closeCount, getUpgradeCount: () => upgradeCount };
  }

  const mockIndexedDB = {
    open: () => {
      const req: Record<string, unknown> = { error: null };
      queueMicrotask(() => {
        if (opts.openError) {
          req.error = new Error("OpenError");
          (req.onerror as (() => void) | undefined)?.();
          return;
        }
        const db = {
          objectStoreNames: { contains: (name: string) => hasStore && createdStores.includes(name) },
          createObjectStore: (name: string) => {
            hasStore = true;
            createdStores.push(name);
            return {};
          },
          close: () => {
            closeCount += 1;
          },
          transaction: () => {
            const tx: Record<string, unknown> = { error: null };
            let pendingOps = 0;
            let settled = false;

            const scheduleFinish = () => {
              queueMicrotask(() => {
                if (settled) return;
                if (opts.abortTx) {
                  settled = true;
                  tx.error = new Error("AbortError");
                  (tx.onabort as (() => void) | undefined)?.();
                  return;
                }
                if (opts.txError) {
                  settled = true;
                  tx.error = new Error("TransactionError");
                  (tx.onerror as (() => void) | undefined)?.();
                  return;
                }
                if (pendingOps === 0) {
                  settled = true;
                  (tx.oncomplete as (() => void) | undefined)?.();
                }
              });
            };

            // IndexedDB auto-commits zero-request transactions at end of task
            scheduleFinish();

            const objectStore = () => ({
              put: (val: unknown, key: string) => {
                pendingOps += 1;
                queueMicrotask(() => {
                  if (!opts.abortTx && !opts.txError) {
                    storeMap.set(key, structuredClone(val));
                  }
                  pendingOps -= 1;
                  scheduleFinish();
                });
              },
              get: (key: string) => {
                pendingOps += 1;
                const getReq: Record<string, unknown> = {};
                queueMicrotask(() => {
                  getReq.result = storeMap.get(key);
                  (getReq.onsuccess as (() => void) | undefined)?.();
                  pendingOps -= 1;
                  scheduleFinish();
                });
                return getReq;
              },
            });

            tx.objectStore = objectStore;
            return tx;
          },
        };
        req.result = db;
        if (!hasStore) {
          upgradeCount += 1;
          (req.onupgradeneeded as (() => void) | undefined)?.();
        }
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };

  (globalThis as unknown as { window?: unknown }).window = {
    indexedDB: mockIndexedDB,
  };

  return {
    storeMap,
    createdStores,
    getCloseCount: () => closeCount,
    getUpgradeCount: () => upgradeCount,
  };
}

function makeVector(seed: number, length = NEURAL_EMBEDDING_DIM): number[] {
  return Array.from({ length }, (_, idx) => Number(((seed + idx * 0.001) % 1).toFixed(6)));
}

function expectedHash(rawKey: string): string {
  return createHash("sha256").update(`minilm-384-v1\u0000${rawKey}`).digest("hex");
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe("IndexedDB neuralVectorStore", () => {
  it("runs onupgradeneeded on first open, round-trips 384d vectors under SHA-256 keys, and handles empty inputs", async () => {
    const env = installMockNeuralIndexedDB();
    const key1 = "Limitation of Liability\u0000The aggregate liability shall not exceed $100,000.";
    const key2 = "Governing Law\u0000This agreement is governed by the laws of Delaware.";
    const vec1 = makeVector(0.1);
    const vec2 = makeVector(0.4);

    // Empty inputs should settle cleanly without hanging
    await expect(saveNeuralVectors([])).resolves.toBeUndefined();
    await expect(loadNeuralVectors([])).resolves.toEqual(new Map());
    expect(env.getUpgradeCount()).toBe(1);
    expect(env.createdStores).toEqual(["vectors"]);

    await saveNeuralVectors([
      [key1, vec1],
      [key2, vec2],
    ]);

    expect(env.storeMap.size).toBe(2);
    expect(env.storeMap.has(expectedHash(key1))).toBe(true);
    expect(env.storeMap.has(expectedHash(key2))).toBe(true);
    for (const storedKey of env.storeMap.keys()) {
      expect(storedKey).not.toBe(key1);
      expect(storedKey).not.toBe(key2);
      expect(storedKey).toMatch(/^[0-9a-f]{64}$/);
    }

    const loaded = await loadNeuralVectors([key1, key2, "missing-clause-key"]);
    expect(loaded.size).toBe(2);
    expect(loaded.get(key1)).toEqual(vec1);
    expect(loaded.get(key2)).toEqual(vec2);
    expect(loaded.has("missing-clause-key")).toBe(false);
    expect(env.getUpgradeCount()).toBe(1);
    expect(env.getCloseCount()).toBe(4);
  });

  it("filters out wrong-dimension, non-finite, non-number element, null, and non-array stored values", async () => {
    const env = installMockNeuralIndexedDB();
    const validKey = "valid-clause";
    const shortKey = "wrong-dimension-clause";
    const nanKey = "nan-clause";
    const infKey = "infinity-clause";
    const stringElemKey = "string-elem-clause";
    const nullKey = "null-clause";
    const nonArrayKey = "non-array-clause";

    const validVec = makeVector(0.25);
    env.storeMap.set(expectedHash(validKey), validVec);
    env.storeMap.set(expectedHash(shortKey), makeVector(0.1, 64));

    const nanVec = makeVector(0.2);
    nanVec[10] = Number.NaN;
    env.storeMap.set(expectedHash(nanKey), nanVec);

    const infVec = makeVector(0.3);
    infVec[20] = Number.POSITIVE_INFINITY;
    env.storeMap.set(expectedHash(infKey), infVec);

    const strVec: unknown[] = makeVector(0.5);
    strVec[5] = "0.5";
    env.storeMap.set(expectedHash(stringElemKey), strVec);

    env.storeMap.set(expectedHash(nullKey), null);
    env.storeMap.set(expectedHash(nonArrayKey), { bad: true });

    const loaded = await loadNeuralVectors([
      validKey,
      shortKey,
      nanKey,
      infKey,
      stringElemKey,
      nullKey,
      nonArrayKey,
    ]);
    expect(loaded.size).toBe(1);
    expect(loaded.get(validKey)).toEqual(validVec);
    expect(loaded.has(shortKey)).toBe(false);
    expect(loaded.has(nanKey)).toBe(false);
    expect(loaded.has(infKey)).toBe(false);
    expect(loaded.has(stringElemKey)).toBe(false);
    expect(loaded.has(nullKey)).toBe(false);
    expect(loaded.has(nonArrayKey)).toBe(false);
  });

  it("resolves best-effort without throwing on missing IndexedDB, open errors, tx aborts, or tx errors", async () => {
    // Missing window entirely
    await expect(saveNeuralVectors([["k", makeVector(0.1)]])).resolves.toBeUndefined();
    await expect(loadNeuralVectors(["k"])).resolves.toEqual(new Map());

    // window exists without indexedDB
    installMockNeuralIndexedDB({ omitIndexedDB: true });
    await expect(saveNeuralVectors([["k", makeVector(0.1)]])).resolves.toBeUndefined();
    await expect(loadNeuralVectors(["k"])).resolves.toEqual(new Map());

    // open fails
    const openFailEnv = installMockNeuralIndexedDB({ openError: true });
    await expect(saveNeuralVectors([["k", makeVector(0.1)]])).resolves.toBeUndefined();
    await expect(loadNeuralVectors(["k"])).resolves.toEqual(new Map());
    expect(openFailEnv.getCloseCount()).toBe(0);

    // transaction aborts after opening db
    const abortEnv = installMockNeuralIndexedDB({ abortTx: true });
    await expect(saveNeuralVectors([["k", makeVector(0.1)]])).resolves.toBeUndefined();
    await expect(loadNeuralVectors(["k"])).resolves.toEqual(new Map());
    expect(abortEnv.getCloseCount()).toBe(2);

    // transaction errors after opening db
    const errEnv = installMockNeuralIndexedDB({ txError: true });
    await expect(saveNeuralVectors([["k", makeVector(0.1)]])).resolves.toBeUndefined();
    await expect(loadNeuralVectors(["k"])).resolves.toEqual(new Map());
    expect(errEnv.getCloseCount()).toBe(2);
  });
});
