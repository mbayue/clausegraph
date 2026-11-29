import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_BUNDLES } from "../src/core/demoBundles.ts";
import {
  EMBEDDING_PROFILES,
  getBundleEmbeddingDim,
  getBundleEmbeddingProfile,
} from "../src/core/embedder.ts";
import { reembedBundleDeterministic } from "../src/core/neuralEmbedder.ts";
import { RelateEngine } from "../src/core/relateEngine.ts";
import { initRelateNode } from "../src/core/relateNode.ts";
import { runHybridContextSearch } from "../src/core/search.ts";
import { bundleToCypherScript, seedRelateEngine } from "../src/core/seeder.ts";
import { runWhatIfSimulationWithEngine } from "../src/core/simulator.ts";
import { detectTraps } from "../src/core/traps.ts";
import type { ContractBundle } from "../src/core/types.ts";

beforeAll(() => {
  initRelateNode();
});

function makeNormalized384(axisA: number, weightA: number, axisB = 0, weightB = 0): number[] {
  const vec = new Array<number>(384).fill(0);
  vec[axisA] += weightA;
  vec[axisB] += weightB;
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
  return vec.map((v) => Math.round((v / norm) * 10000) / 10000);
}

describe("Pluggable Embedding Profile (64-dim & 384-dim)", () => {
  it("resolves bundle embedding dimension & profile and throws on mixed clause dimensions", () => {
    const base = DEMO_BUNDLES[0].build();
    expect(getBundleEmbeddingDim(base)).toBe(64);
    expect(getBundleEmbeddingProfile(base).id).toBe("deterministic-64");

    const mixed: ContractBundle = structuredClone(base);
    mixed.clauses[0].embedding = new Array(384).fill(0.05);
    mixed.clauses[1].embedding = new Array(64).fill(0.1);
    expect(() => getBundleEmbeddingDim(mixed)).toThrow(/expected 384 dimensions, got 64/);
  });

  it("seeds a 384-dim Relate vector index, detects traps, runs hybrid search, and preserves 384-dim in What-If", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const with384: ContractBundle = {
      ...structuredClone(bundle),
      embeddingProfile: "neural-minilm-384",
      clauses: bundle.clauses.map((c, idx) => {
        // Place MSA-9.1 & SOW-2026-5.1 near axis 10, others on orthogonal axes
        if (c.id === "MSA-9.1") {
          return { ...c, embedding: makeNormalized384(10, 1, 11, 0.15) };
        }
        if (c.id === "SOW-2026-5.1") {
          return { ...c, embedding: makeNormalized384(10, 1, 12, 0.15) };
        }
        return { ...c, embedding: makeNormalized384(20 + idx, 1) };
      }),
    };

    expect(getBundleEmbeddingDim(with384)).toBe(384);
    expect(getBundleEmbeddingProfile(with384).id).toBe("neural-minilm-384");

    const script = bundleToCypherScript(with384);
    expect(script).toContain("`vector.dimensions`: 384");

    const engine = seedRelateEngine(with384);
    try {
      const traps = detectTraps(engine, with384);
      expect(traps.some((t) => t.id === "SEMANTIC-MSA-9.1-SOW-2026-5.1")).toBe(true);

      const queryVec = makeNormalized384(10, 1);
      const searchRes = runHybridContextSearch(engine, "mandatory arbitration vs litigation", {
        queryVector: queryVec,
        minScore: EMBEDDING_PROFILES["neural-minilm-384"].searchMinScore,
      });
      expect(searchRes.hits.map((h) => h.clauseId)).toEqual(
        expect.arrayContaining(["MSA-9.1", "SOW-2026-5.1"])
      );

      // What-If simulation must preserve 384-dim vectors cleanly
      const { simulation, engine: simEngine } = runWhatIfSimulationWithEngine(
        with384,
        [{ type: "strike_clause", clauseId: "ADD1-2.1" }],
        traps
      );
      try {
        expect(simulation.mutatedBundle.embeddingProfile).toBe("neural-minilm-384");
        expect(simulation.resolvedTraps.some((t) => t.category === "SHADOW_DEFINITION_OVERRIDE")).toBe(
          true
        );
      } finally {
        simEngine.dispose();
      }
    } finally {
      engine.dispose();
    }

    // Re-embedding back to deterministic resets dimensions to 64
    const restored = reembedBundleDeterministic(with384);
    expect(restored.embeddingProfile).toBe("deterministic-64");
    expect(getBundleEmbeddingDim(restored)).toBe(64);
    expect(restored.clauses.every((c) => c.embedding?.length === 64)).toBe(true);
  });

  it("throws a clear error if a 384-dim bundle has a clause missing an embedding or non-finite queryVector", () => {
    const base = DEMO_BUNDLES[0].build();
    const broken: ContractBundle = {
      ...structuredClone(base),
      embeddingProfile: "neural-minilm-384",
      clauses: base.clauses.map((c, idx) => ({
        ...c,
        embedding: idx === 0 ? undefined : new Array(384).fill(0.05),
      })),
    };
    expect(() => bundleToCypherScript(broken)).toThrow(/Missing 384-dim embedding/);

    const engine = seedRelateEngine(base);
    try {
      expect(() =>
        runHybridContextSearch(engine, "liability", { queryVector: [Number.NaN] })
      ).toThrow(/finite number/);
      expect(() =>
        runHybridContextSearch(engine, "liability", { queryVector: [] })
      ).toThrow(/must not be empty/);
    } finally {
      engine.dispose();
    }

    // RelateEngine must fail loudly after dispose() rather than calling freed WASM memory
    const temp = new RelateEngine();
    temp.dispose();
    expect(() => temp.execute("RETURN 1 AS ok")).toThrow(/disposed/);

    // Non-finite elements & mismatched embeddingProfile vs clause vector length must reject
    const nonFinite: ContractBundle = structuredClone(base);
    nonFinite.clauses[0].embedding = new Array(64).fill(0);
    nonFinite.clauses[0].embedding[5] = Number.POSITIVE_INFINITY;
    expect(() => getBundleEmbeddingDim(nonFinite)).toThrow(/finite number/);

    const declaredMismatch: ContractBundle = {
      ...structuredClone(base),
      embeddingProfile: "deterministic-64",
      clauses: base.clauses.map((c) => ({ ...c, embedding: new Array(384).fill(0.05) })),
    };
    expect(() => getBundleEmbeddingDim(declaredMismatch)).toThrow(/declares embeddingProfile/);
  });
});
