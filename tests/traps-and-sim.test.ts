import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_BUNDLES } from "../src/core/demoBundles.ts";
import { initRelateNode } from "../src/core/relateNode.ts";
import { seedRelateEngine } from "../src/core/seeder.ts";
import { generateRedlineMemo, runWhatIfSimulation } from "../src/core/simulator.ts";
import { detectTraps } from "../src/core/traps.ts";

beforeAll(() => {
  initRelateNode();
});

describe("5-Trap Cypher & Vector Suite on Demo Bundles", () => {
  it("detects all 5 trap categories in the Acme Cloud Enterprise Deal bundle", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const engine = seedRelateEngine(bundle);
    const traps = detectTraps(engine, bundle);

    const categories = new Set(traps.map((t) => t.category));
    expect(categories.has("SHADOW_DEFINITION_OVERRIDE")).toBe(true);
    expect(categories.has("PRECEDENCE_CLASH")).toBe(true);
    expect(categories.has("DANGLING_CITATION")).toBe(true);
    expect(categories.has("SILENT_SEMANTIC_CONTRADICTION")).toBe(true);
    expect(categories.has("UNDEFINED_TERM_RISK")).toBe(true);
    expect(traps.length).toBeGreaterThanOrEqual(6);
  });

  it("detects multi-hop override, precedence clash, dangling citation, and undefined term in Founder Offer Pack", () => {
    const bundle = DEMO_BUNDLES[1].build();
    const engine = seedRelateEngine(bundle);
    const traps = detectTraps(engine, bundle);

    const categories = new Set(traps.map((t) => t.category));
    expect(categories.has("SHADOW_DEFINITION_OVERRIDE")).toBe(true);
    expect(categories.has("PRECEDENCE_CLASH")).toBe(true);
    expect(categories.has("DANGLING_CITATION")).toBe(true);
    expect(categories.has("UNDEFINED_TERM_RISK")).toBe(true);
  });
});

describe("What-If Redline Simulation", () => {
  it("resolves Shadow Definition Override when striking ADD1-2.1 and runs fast in ephemeral RelateDb", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const sim = runWhatIfSimulation(bundle, [{ type: "strike_clause", clauseId: "ADD1-2.1" }]);

    expect(sim.resolvedTraps.some((t) => t.category === "SHADOW_DEFINITION_OVERRIDE")).toBe(true);
    expect(sim.newTraps.length).toBe(0);
    expect(sim.elapsedMs).toBeLessThan(250);

    const memo = generateRedlineMemo(bundle, sim);
    expect(memo).toContain("Surgical Redline Memo");
    expect(memo).toContain("ADD1-2.1");
    expect(memo).toContain("Traps Resolved");
  });

  it("introduces a new Dangling Citation trap when striking a cited clause (MSA-4.2)", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const sim = runWhatIfSimulation(bundle, [{ type: "strike_clause", clauseId: "MSA-4.2" }]);

    expect(
      sim.newTraps.some(
        (t) => t.category === "DANGLING_CITATION" && t.involvedClauseIds.includes("MSA-6.1")
      )
    ).toBe(true);
  });

  it("resolves a Precedence Clash when overriding notice_days to align tiers", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const sim = runWhatIfSimulation(bundle, [
      { type: "override_param", clauseId: "DPA-3.2", noticeDays: 3 },
    ]);

    expect(
      sim.resolvedTraps.some(
        (t) => t.category === "PRECEDENCE_CLASH" && t.involvedClauseIds.includes("DPA-3.2")
      )
    ).toBe(true);
  });
});
