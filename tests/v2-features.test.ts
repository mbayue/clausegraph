import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_BUNDLES } from "../src/core/demoBundles.ts";
import { initRelateNode } from "../src/core/relateNode.ts";
import { runHybridContextSearch } from "../src/core/search.ts";
import { seedRelateEngine } from "../src/core/seeder.ts";
import { setDocumentPrecedence } from "../src/core/simulator.ts";
import { detectTraps } from "../src/core/traps.ts";

beforeAll(() => {
  initRelateNode();
});

describe("Hybrid Context Search (Vector + 1-Hop Graph Expansion)", () => {
  it("finds semantically matching breach clauses across documents and expands 1-hop neighbors", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const engine = seedRelateEngine(bundle);

    const res = runHybridContextSearch(engine, "data breach security incident notification hours");
    expect(res.hits.length).toBeGreaterThanOrEqual(2);
    const hitIds = res.hits.map((h) => h.clauseId);
    expect(hitIds).toContain("MSA-7.1");
    expect(hitIds).toContain("DPA-3.2");
    expect(res.cypherQuery).toContain("db.index.vector.queryNodes('clause_vec'");
    expect(res.elapsedMs).toBeLessThan(200);
  });

  it("expands 1-hop structural neighbors (AMENDS, CITES, USES_TERM) around indemnification hits", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const engine = seedRelateEngine(bundle);

    const res = runHybridContextSearch(engine, "indemnify third-party IP claims");
    expect(res.hits.some((h) => h.clauseId === "MSA-6.1")).toBe(true);
    // MSA-6.1 cites MSA-4.2, uses TERM-AFFILIATE, and cites MISSING-MSA-8.4
    expect(res.highlightedNodeIds).toContain("MSA-4.2");
    expect(res.highlightedNodeIds).toContain("TERM-AFFILIATE");
    expect(res.highlightedEdges.some((e) => e.source === "MSA-6.1" && e.target === "MSA-4.2")).toBe(true);
  });

  it("returns empty results cleanly for blank queries", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const engine = seedRelateEngine(bundle);
    const res = runHybridContextSearch(engine, "   ");
    expect(res.hits).toEqual([]);
    expect(res.highlightedNodeIds).toEqual([]);
  });
});

describe("Live Precedence Tier Re-Ordering", () => {
  it("updates document precedence immutably and shifts Precedence Clash detection live", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const snapshot = structuredClone(bundle);

    // Lowering DPA from tier 2 to tier 1 puts DPA on the same tier as MSA (no tier clash)
    const retiered = setDocumentPrecedence(bundle, "DPA", 1);
    expect(bundle).toEqual(snapshot);
    expect(retiered.documents.find((d) => d.id === "DPA")?.precedence).toBe(1);

    const traps = detectTraps(seedRelateEngine(retiered), retiered);
    expect(traps.some((t) => t.id === "CLASH-MSA-7.1-DPA-3.2")).toBe(false);
  });
});
