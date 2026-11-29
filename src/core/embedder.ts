import type {
  ContractBundle,
  EmbeddingProfileConfig,
  EmbeddingProfileId,
} from "./types.ts";

export const EMBEDDING_DIM = 64;
export const NEURAL_EMBEDDING_DIM = 384;

export const EMBEDDING_PROFILES: Record<EmbeddingProfileId, EmbeddingProfileConfig> = {
  "deterministic-64": {
    id: "deterministic-64",
    label: "Deterministic 64-dim",
    dimensions: EMBEDDING_DIM,
    semanticTrapThreshold: 0.72,
    searchMinScore: 0.25,
  },
  "neural-minilm-384": {
    id: "neural-minilm-384",
    label: "Local Neural 384-dim (MiniLM)",
    dimensions: NEURAL_EMBEDDING_DIM,
    semanticTrapThreshold: 0.72,
    searchMinScore: 0.65,
  },
};

export function assertFiniteVector(
  vec: readonly number[],
  expectedDim: number | null,
  context: string
): void {
  if (vec.length === 0) {
    throw new Error(`${context}: embedding vector must not be empty.`);
  }
  if (expectedDim !== null && vec.length !== expectedDim) {
    throw new Error(
      `${context}: expected ${expectedDim} dimensions, got ${vec.length}.`
    );
  }
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new Error(
        `${context}: embedding element at index ${i} must be a finite number.`
      );
    }
  }
}

export function getBundleEmbeddingDim(bundle: ContractBundle): number {
  let detectedDim: number | null = null;
  for (const clause of bundle.clauses) {
    if (!clause.embedding || clause.embedding.length === 0) continue;
    assertFiniteVector(clause.embedding, detectedDim, `Clause ${clause.id}`);
    if (detectedDim === null) {
      detectedDim = clause.embedding.length;
    }
  }
  if (detectedDim !== null) {
    if (
      bundle.embeddingProfile &&
      EMBEDDING_PROFILES[bundle.embeddingProfile] &&
      EMBEDDING_PROFILES[bundle.embeddingProfile].dimensions !== detectedDim
    ) {
      throw new Error(
        `Bundle "${bundle.id}" declares embeddingProfile "${bundle.embeddingProfile}" (${EMBEDDING_PROFILES[bundle.embeddingProfile].dimensions}d) but clauses have ${detectedDim}d vectors.`
      );
    }
    return detectedDim;
  }
  if (bundle.embeddingProfile && EMBEDDING_PROFILES[bundle.embeddingProfile]) {
    return EMBEDDING_PROFILES[bundle.embeddingProfile].dimensions;
  }
  return EMBEDDING_DIM;
}

export function getBundleEmbeddingProfile(bundle: ContractBundle): EmbeddingProfileConfig {
  const dim = getBundleEmbeddingDim(bundle);
  if (bundle.embeddingProfile && EMBEDDING_PROFILES[bundle.embeddingProfile]) {
    return EMBEDDING_PROFILES[bundle.embeddingProfile];
  }
  if (dim === NEURAL_EMBEDDING_DIM) {
    return EMBEDDING_PROFILES["neural-minilm-384"];
  }
  return EMBEDDING_PROFILES["deterministic-64"];
}

const LEGAL_CONCEPT_BUCKETS: ReadonlyArray<readonly string[]> = [
  ["liability", "cap", "aggregate", "damages", "limitation", "consequential", "unlimited", "recoverable", "exposure"],
  ["indemnify", "indemnification", "indemnity", "hold", "harmless", "defend", "third-party", "claims"],
  ["breach", "incident", "security", "unauthorized", "disclosure", "notify", "notification", "personal", "data"],
  ["termination", "terminate", "cancel", "cancellation", "renewal", "auto-renew", "convenience", "cure"],
  ["arbitration", "litigation", "dispute", "court", "venue", "jurisdiction", "governing", "law", "forum", "binding"],
  ["intellectual", "property", "invention", "inventions", "assignment", "assign", "patent", "copyright", "ownership", "carve-out"],
  ["confidential", "confidentiality", "proprietary", "trade", "secret", "non-disclosure", "nda"],
  ["affiliate", "affiliates", "subsidiary", "subsidiaries", "entity", "entities", "control", "controlled", "parent"],
  ["payment", "fees", "invoice", "invoices", "net", "billing", "subscription", "charges", "refund"],
  ["warranty", "warranties", "disclaimer", "merchantability", "fitness", "as-is", "sla", "uptime"],
  ["non-compete", "non-solicitation", "restrictive", "covenant", "competitor", "competing", "solicit"],
  ["equity", "vesting", "options", "shares", "cliff", "acceleration", "stock", "grant", "exercise"],
  ["subprocessor", "subcontractor", "processor", "controller", "gdpr", "ccpa", "dpa", "transfer"],
  ["notice", "days", "hours", "written", "period", "deadline", "promptly", "prior"],
  ["amend", "amends", "amendment", "supersede", "supersedes", "override", "precedence", "conflict", "replaces", "deletes"],
  ["definition", "defined", "means", "shall", "interpret", "interpretation", "term"],
];

function fnv1aHash(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9$-]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Deterministic 64-dim local semantic embedder.
 * Combines 16 legal-domain concept dimensions (weighted for cross-document semantic recall)
 * with 48 signed feature-hashed token & bigram dimensions, L2-normalized for cosine similarity.
 */
export function embedText(text: string): number[] {
  const vec = new Float64Array(EMBEDDING_DIM);
  const tokens = tokenize(text);
  if (tokens.length === 0) {
    vec[0] = 1;
    return Array.from(vec);
  }

  // 1. Legal concept dimensions [0..15]
  const tokenSet = new Set(tokens);
  for (let b = 0; b < LEGAL_CONCEPT_BUCKETS.length; b++) {
    let hits = 0;
    for (const kw of LEGAL_CONCEPT_BUCKETS[b]) {
      if (tokenSet.has(kw)) hits += 1;
    }
    if (hits > 0) {
      vec[b] += Math.min(3.5, 1.4 * Math.sqrt(hits));
    }
  }

  // 2. Signed feature-hashed unigrams & bigrams [16..63]
  const hashSlots = EMBEDDING_DIM - LEGAL_CONCEPT_BUCKETS.length;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const h = fnv1aHash(tok);
    const idx = LEGAL_CONCEPT_BUCKETS.length + (h % hashSlots);
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * 0.45;

    if (i + 1 < tokens.length) {
      const bi = `${tok}_${tokens[i + 1]}`;
      const bh = fnv1aHash(bi);
      const bidx = LEGAL_CONCEPT_BUCKETS.length + (bh % hashSlots);
      const bsign = (bh & 1) === 0 ? 1 : -1;
      vec[bidx] += bsign * 0.3;
    }
  }

  // L2 normalize
  let normSq = 0;
  for (let i = 0; i < EMBEDDING_DIM; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  return Array.from(vec, (v) => Math.round((v / norm) * 10000) / 10000);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}
