// Persists MiniLM clause vectors so a reload doesn't re-embed every clause.
// Separate DB from bundleStore so bundle schema/versioning stays untouched.
// Keys are SHA-256 hashes of the embed input, so no clause text is duplicated
// as keys. Bump MODEL_TAG if the model, quantization, or embed text format changes.
import { NEURAL_EMBEDDING_DIM } from "../core/embedder.ts";

const DB_NAME = "clausegraph-neural-vectors";
const STORE = "vectors";
const MODEL_TAG = "minilm-384-v1";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("open failed"));
  });
}

async function hashKey(key: string): Promise<string> {
  const data = new TextEncoder().encode(`${MODEL_TAG}\u0000${key}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

function isValidVector(v: unknown): v is number[] {
  return (
    Array.isArray(v) &&
    v.length === NEURAL_EMBEDDING_DIM &&
    v.every((x) => typeof x === "number" && Number.isFinite(x))
  );
}

export async function loadNeuralVectors(
  keys: string[]
): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  let db: IDBDatabase | undefined;
  try {
    const hashes = await Promise.all(keys.map(hashKey));
    db = await open();
    const conn = db;
    await new Promise<void>((resolve) => {
      const tx = conn.transaction(STORE, "readonly");
      const store = tx.objectStore(STORE);
      hashes.forEach((h, i) => {
        const r = store.get(h);
        r.onsuccess = () => {
          if (isValidVector(r.result)) out.set(keys[i], r.result);
        };
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    /* persistence is best-effort */
  } finally {
    db?.close();
  }
  return out;
}

export async function saveNeuralVectors(
  entries: Array<[string, number[]]>
): Promise<void> {
  let db: IDBDatabase | undefined;
  try {
    const hashes = await Promise.all(entries.map(([key]) => hashKey(key)));
    db = await open();
    const conn = db;
    await new Promise<void>((resolve) => {
      const tx = conn.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      entries.forEach(([, vec], i) => store.put(vec, hashes[i]));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  } catch {
    /* best-effort */
  } finally {
    db?.close();
  }
}
