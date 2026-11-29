import type { ContractBundle } from "../core/types.ts";

const DB_NAME = "clausegraph-db";
const DB_VERSION = 1;
const STORE_NAME = "bundles";
const LEGACY_STORAGE_KEY = "clausegraph.customBundles.v1";
const ACTIVE_ID_KEY = "clausegraph.activeBundleId.v1";

export interface StoreWriteResult {
  ok: boolean;
  error?: string;
}

let inflightLoad: Promise<ContractBundle[]> | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !("indexedDB" in window) || !window.indexedDB) {
      reject(new Error("IndexedDB is unavailable in this browser context."));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onblocked = () => {
      reject(new Error("IndexedDB open was blocked by another tab."));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB."));
  });
}

export function normalizeStoredBundle(raw: unknown): ContractBundle | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<ContractBundle>;
  if (
    typeof obj.id !== "string" ||
    !obj.id.trim() ||
    !Array.isArray(obj.documents) ||
    !Array.isArray(obj.clauses)
  ) {
    return null;
  }
  return {
    id: obj.id,
    name: typeof obj.name === "string" && obj.name ? obj.name : obj.id,
    description: typeof obj.description === "string" ? obj.description : "",
    documents: obj.documents,
    clauses: obj.clauses,
    definedTerms: Array.isArray(obj.definedTerms) ? obj.definedTerms : [],
    parties: Array.isArray(obj.parties) ? obj.parties : [],
    deadlines: Array.isArray(obj.deadlines) ? obj.deadlines : [],
    missingSections: Array.isArray(obj.missingSections) ? obj.missingSections : [],
    citations: Array.isArray(obj.citations) ? obj.citations : [],
    amendments: Array.isArray(obj.amendments) ? obj.amendments : [],
    termUsages: Array.isArray(obj.termUsages) ? obj.termUsages : [],
  };
}

function stripEmbeddings(bundle: ContractBundle): ContractBundle {
  return {
    ...bundle,
    clauses: bundle.clauses.map(({ embedding: _unused, ...rest }) => rest),
  };
}

export function getSavedActiveBundleId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACTIVE_ID_KEY);
  } catch {
    return null;
  }
}

export function saveActiveBundleId(id: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_ID_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_ID_KEY);
    }
  } catch {
    // Ignore restricted storage environments
  }
}

export async function saveCustomBundle(bundle: ContractBundle): Promise<StoreWriteResult> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const normalized = normalizeStoredBundle(bundle);
    if (!normalized) {
      return { ok: false, error: "Invalid contract bundle cannot be saved." };
    }
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(stripEmbeddings(normalized));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write aborted."));
    });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save uploaded deal locally.";
    return { ok: false, error: message };
  } finally {
    db?.close();
  }
}

export async function deleteCustomBundle(id: string): Promise<StoreWriteResult> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB delete aborted."));
    });
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete deal from local storage.";
    return { ok: false, error: message };
  } finally {
    db?.close();
  }
}

async function loadAllCustomBundlesInternal(): Promise<ContractBundle[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();

    // One-time migration from legacy localStorage (guarded against SecurityError or corrupt JSON)
    try {
      const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw);
        if (Array.isArray(legacyParsed)) {
          const validLegacy = legacyParsed
            .map((item) => normalizeStoredBundle(item))
            .filter((b): b is ContractBundle => b !== null);
          if (validLegacy.length > 0) {
            await new Promise<void>((resolve, reject) => {
              const tx = db!.transaction(STORE_NAME, "readwrite");
              const store = tx.objectStore(STORE_NAME);
              for (const item of validLegacy) {
                store.put(stripEmbeddings(item));
              }
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error ?? new Error("Legacy migration failed."));
              tx.onabort = () => reject(tx.error ?? new Error("Legacy migration aborted."));
            });
          }
        }
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      }
    } catch {
      try {
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
      } catch {
        // Ignore restricted localStorage
      }
    }

    const bundles = await new Promise<ContractBundle[]>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const result = Array.isArray(req.result) ? req.result : [];
        resolve(
          result
            .map((item) => normalizeStoredBundle(item))
            .filter((b): b is ContractBundle => b !== null)
        );
      };
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed."));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB read aborted."));
    });

    return bundles;
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export function loadAllCustomBundles(): Promise<ContractBundle[]> {
  if (!inflightLoad) {
    inflightLoad = loadAllCustomBundlesInternal().finally(() => {
      inflightLoad = null;
    });
  }
  return inflightLoad;
}
