import { NEURAL_EMBEDDING_DIM, embedText } from "./embedder.ts";
import type { ContractBundle } from "./types.ts";

export const NEURAL_MODEL_ID = "Xenova/all-MiniLM-L6-v2";

export interface NeuralProgressInfo {
  status: string;
  progress?: number;
  file?: string;
}

export type NeuralProgressCallback = (info: NeuralProgressInfo) => void;

type FeatureExtractor = (
  inputs: string | string[],
  options?: { pooling?: "mean" | "none" | "cls"; normalize?: boolean }
) => Promise<{ data: Float32Array | number[] }>;

let extractorPromise: Promise<FeatureExtractor> | null = null;
let inferenceChain: Promise<void> = Promise.resolve();
const progressListeners = new Set<NeuralProgressCallback>();

function enqueueInference<T>(task: () => Promise<T>): Promise<T> {
  const run = inferenceChain.then(task, task);
  inferenceChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function roundVec(values: ArrayLike<number>, start: number, dim: number): number[] {
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    const raw = values[start + i];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      throw new Error(`Neural embedder returned non-finite value at index ${start + i}.`);
    }
    out[i] = Math.round(raw * 10000) / 10000;
  }
  return out;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
}

export function resetNeuralEmbedderCache(): void {
  extractorPromise = null;
}

export async function loadNeuralEmbedder(
  onProgress?: NeuralProgressCallback
): Promise<FeatureExtractor> {
  if (onProgress) {
    progressListeners.add(onProgress);
  }
  if (!extractorPromise) {
    extractorPromise = (async () => {
      try {
        const { pipeline } = await import("@huggingface/transformers");
        const extractor = await pipeline("feature-extraction", NEURAL_MODEL_ID, {
          dtype: "q8",
          progress_callback: (raw: unknown) => {
            if (progressListeners.size === 0 || !raw || typeof raw !== "object") return;
            const info = raw as Record<string, unknown>;
            const event: NeuralProgressInfo = {
              status: typeof info.status === "string" ? info.status : "loading",
              progress: typeof info.progress === "number" ? info.progress : undefined,
              file: typeof info.file === "string" ? info.file : undefined,
            };
            for (const listener of progressListeners) {
              listener(event);
            }
          },
        });
        return extractor as unknown as FeatureExtractor;
      } catch (err) {
        extractorPromise = null;
        throw err;
      }
    })();
  }
  try {
    return await extractorPromise;
  } finally {
    if (onProgress) {
      progressListeners.delete(onProgress);
    }
  }
}

export async function embedTextsNeural(
  texts: string[],
  optionsOrCallback?:
    | NeuralProgressCallback
    | { onProgress?: NeuralProgressCallback; signal?: AbortSignal }
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const onProgress =
    typeof optionsOrCallback === "function" ? optionsOrCallback : optionsOrCallback?.onProgress;
  const signal =
    typeof optionsOrCallback === "function" ? undefined : optionsOrCallback?.signal;

  throwIfAborted(signal);
  const extractor = await loadNeuralEmbedder(onProgress);
  throwIfAborted(signal);

  return enqueueInference(async () => {
    const results: number[][] = [];
    for (const text of texts) {
      throwIfAborted(signal);
      const trimmed = text.trim();
      if (!trimmed) {
        const fallback = new Array<number>(NEURAL_EMBEDDING_DIM).fill(0);
        fallback[0] = 1;
        results.push(fallback);
        continue;
      }
      let tensor: { data: Float32Array | number[] };
      try {
        tensor = await extractor(trimmed, { pooling: "mean", normalize: true });
      } catch (err) {
        resetNeuralEmbedderCache();
        throw err;
      }
      if (!tensor?.data || tensor.data.length !== NEURAL_EMBEDDING_DIM) {
        throw new Error(
          `Unexpected neural embedding length: expected ${NEURAL_EMBEDDING_DIM}, got ${tensor?.data?.length ?? 0}.`
        );
      }
      results.push(roundVec(tensor.data, 0, NEURAL_EMBEDDING_DIM));
    }
    return results;
  });
}

export async function embedQueryNeural(
  query: string,
  options?: { onProgress?: NeuralProgressCallback; signal?: AbortSignal }
): Promise<number[]> {
  const [vec] = await embedTextsNeural([query], options);
  return vec;
}

export async function reembedBundleNeural(
  bundle: ContractBundle,
  options?: { onProgress?: NeuralProgressCallback; signal?: AbortSignal }
): Promise<ContractBundle> {
  const texts = bundle.clauses.map((c) => `${c.title} ${c.body}`);
  const vectors = await embedTextsNeural(texts, options);
  return {
    ...bundle,
    embeddingProfile: "neural-minilm-384",
    clauses: bundle.clauses.map((c, idx) => ({
      ...c,
      embedding: vectors[idx],
    })),
  };
}

export function reembedBundleDeterministic(bundle: ContractBundle): ContractBundle {
  return {
    ...bundle,
    embeddingProfile: "deterministic-64",
    clauses: bundle.clauses.map((c) => ({
      ...c,
      embedding: embedText(`${c.title} ${c.body}`),
    })),
  };
}
