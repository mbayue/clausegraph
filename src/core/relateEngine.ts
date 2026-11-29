import init, { initSync, RelateDb, renderResult } from "@relate/relate-wasm";

let initialized = false;

export async function initRelateBrowser(): Promise<void> {
  if (initialized) return;
  await init();
  initialized = true;
}

export function initRelateFromBytes(wasmBytes: Uint8Array | ArrayBuffer): void {
  if (initialized) return;
  initSync({ module: wasmBytes });
  initialized = true;
}

export function isRelateInitialized(): boolean {
  return initialized;
}

export interface CypherResultEnvelope {
  columns?: string[];
  rows?: unknown[];
  error?: string | null;
  stats?: Record<string, number>;
}

export interface RenderedRelateOutput {
  kind: string;
  text?: string;
  table?: { columns: string[]; rows: unknown[][] };
  graph?: {
    nodes: Array<{ id: string | number; labels?: string[]; properties?: Record<string, unknown> }>;
    rels: Array<{
      id: string | number;
      type?: string;
      start?: string | number;
      end?: string | number;
      properties?: Record<string, unknown>;
    }>;
  };
  stats?: Record<string, unknown>;
}

export class RelateEngine {
  private readonly db: RelateDb;
  private disposed = false;

  constructor() {
    if (!initialized) {
      throw new Error(
        "Relate WASM is not initialized. Call initRelateBrowser() or initRelateNode() first."
      );
    }
    this.db = new RelateDb();
  }

  private ensureActive(): void {
    if (this.disposed) {
      throw new Error("RelateEngine has already been disposed.");
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.db.free();
  }

  execute(query: string, params?: Record<string, unknown> | null): CypherResultEnvelope {
    this.ensureActive();
    const paramsJson = params ? JSON.stringify(params) : null;
    const raw = this.db.execute(query, paramsJson);
    return JSON.parse(raw) as CypherResultEnvelope;
  }

  executeRaw(query: string, params?: Record<string, unknown> | null): string {
    this.ensureActive();
    const paramsJson = params ? JSON.stringify(params) : null;
    return this.db.execute(query, paramsJson);
  }

  executeScript(script: string, params?: Record<string, unknown> | null): CypherResultEnvelope[] {
    this.ensureActive();
    const paramsJson = params ? JSON.stringify(params) : null;
    const rawList = this.db.executeScript(script, paramsJson);
    return rawList.map((raw) => JSON.parse(raw) as CypherResultEnvelope);
  }

  queryRows<T extends Record<string, unknown> = Record<string, unknown>>(
    query: string,
    params?: Record<string, unknown> | null
  ): T[] {
    const res = this.execute(query, params);
    if (res.error) {
      throw new Error(`Relate Cypher error: ${res.error}\nQuery:\n${query}`);
    }
    const cols = res.columns ?? [];
    const rows = res.rows ?? [];
    return rows.map((row) => {
      if (!Array.isArray(row) && row !== null && typeof row === "object") {
        return row as T;
      }
      const arr = row as unknown[];
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < cols.length; i++) {
        obj[cols[i]] = arr[i];
      }
      return obj as T;
    });
  }

  executeAndRender(
    query: string,
    params?: Record<string, unknown> | null
  ): { envelope: CypherResultEnvelope; rendered: RenderedRelateOutput } {
    const raw = this.executeRaw(query, params);
    const envelope = JSON.parse(raw) as CypherResultEnvelope;
    const rendered = JSON.parse(renderResult([raw])) as RenderedRelateOutput;
    return { envelope, rendered };
  }
}
