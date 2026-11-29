import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_BUNDLES } from "../src/core/demoBundles.ts";
import { embedText } from "../src/core/embedder.ts";
import { parseContractBundle } from "../src/core/parser.ts";
import { RelateEngine } from "../src/core/relateEngine.ts";
import { initRelateNode } from "../src/core/relateNode.ts";
import { bundleToCypherScript, seedRelateEngine } from "../src/core/seeder.ts";
import { applyRedlineMutations, mergeParamOverride } from "../src/core/simulator.ts";
import { detectTraps } from "../src/core/traps.ts";
import { buildFlowGraph } from "../src/web/graphLayout.ts";

beforeAll(() => {
  initRelateNode();
});

describe("Regression Guards", () => {
  it("assigns finite positive width and height to all 4 React Flow node types for MiniMap rendering", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const engine = seedRelateEngine(bundle);
    const traps = detectTraps(engine, bundle);
    const { nodes } = buildFlowGraph(bundle, traps, traps[0] ?? null, bundle.clauses[0]?.id ?? null);

    const types = new Set(nodes.map((n) => n.type));
    expect(types.has("tierHeader")).toBe(true);
    expect(types.has("clauseNode")).toBe(true);
    expect(types.has("termNode")).toBe(true);
    expect(types.has("missingNode")).toBe(true);

    for (const node of nodes) {
      expect(typeof node.width).toBe("number");
      expect(typeof node.height).toBe("number");
      expect(node.width).toBeGreaterThan(0);
      expect(node.height).toBeGreaterThan(0);
    }
  });

  it("detects the exact 8 expected traps (0 false positives) on examples/long-enterprise-deal", () => {
    const dir = path.resolve("examples/long-enterprise-deal");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
    const inputs = files.map((filename) => ({
      filename,
      content: fs.readFileSync(path.join(dir, filename), "utf8"),
    }));

    const bundle = parseContractBundle(inputs, { id: "long-deal", name: "Long Deal" });
    const engine = seedRelateEngine(bundle);
    const traps = detectTraps(engine, bundle);

    const trapIds = traps.map((t) => t.id).sort();
    expect(trapIds).toEqual([
      "CLASH-MSA-6.1-ADD1-3.1",
      "CLASH-MSA-8.1-DPA-3.1",
      "CLASH-MSA-9.1-SOW-2026-4.1",
      "DANGLING-MSA-7.1-MISSING-MSA-11.4",
      "SEMANTIC-MSA-10.1-SOW-2026-5.1",
      "SHADOW-ADD1-2.1-TERM-AUTHORIZED_USER-MSA-2.1",
      "SHADOW-ADD1-2.1-TERM-AUTHORIZED_USER-MSA-7.1-MSA-6.1",
      "UNDEF-SOW-2026-3.1-TERM-CATASTROPHIC_REGULATORY_FAILURE",
    ]);
  });

  it("deduplicates colliding Document IDs when multiple addenda lack Doc-ID headers", () => {
    const bundle = parseContractBundle([
      { filename: "addendum-first.md", content: "## 1.1 First\nClause one." },
      { filename: "addendum-second.md", content: "## 1.1 Second\nClause two." },
    ]);

    expect(bundle.documents.map((d) => d.id)).toEqual(["ADD1", "ADD2"]);
    expect(bundle.clauses.map((c) => c.id)).toEqual(["ADD1-1.1", "ADD2-1.1"]);
  });

  it("exports a standalone seed.cypher script that builds clause_vec and runs vector search end-to-end", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const script = bundleToCypherScript(bundle);
    expect(script).toContain("CREATE VECTOR INDEX clause_vec");

    const fresh = new RelateEngine();
    const errs = fresh.executeScript(script).filter((r) => r.error);
    expect(errs).toEqual([]);

    const queryVec = embedText("mandatory binding arbitration in Delaware courts");
    const rows = fresh.queryRows<{ id: string; score: number }>(
      `CALL db.index.vector.queryNodes('clause_vec', 3, [${queryVec.join(", ")}]) YIELD node, score RETURN node.id AS id, score`
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].score).toBeGreaterThan(0.5);
  });

  it("keeps applyRedlineMutations immutable and merges sibling override_param edits", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const snapshot = structuredClone(bundle);

    const m1 = mergeParamOverride([], "MSA-4.2", { capAmount: 250000 });
    const m2 = mergeParamOverride(m1, "MSA-4.2", { noticeDays: 45 });
    expect(m2).toEqual([
      { type: "override_param", clauseId: "MSA-4.2", capAmount: 250000, noticeDays: 45 },
    ]);

    const mutated = applyRedlineMutations(bundle, m2);
    expect(bundle).toEqual(snapshot);
    const updated = mutated.clauses.find((c) => c.id === "MSA-4.2");
    expect(updated?.capAmount).toBe(250000);
    expect(updated?.noticeDays).toBe(45);
  });

  it("enforces src/core/ import boundary (no React/DOM imports, Node builtins isolated to relateNode.ts)", () => {
    const coreDir = path.resolve("src/core");
    const collectTs = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          out.push(...collectTs(full));
        } else if (entry.isFile() && entry.name.endsWith(".ts")) {
          out.push(path.relative(coreDir, full).replace(/\\/g, "/"));
        }
      }
      return out;
    };

    for (const relPath of collectTs(coreDir)) {
      const src = fs.readFileSync(path.join(coreDir, relPath), "utf8");
      expect(src, `${relPath} must not import React or React Flow`).not.toMatch(
        /from\s+["'](?:react|react-dom|@xyflow\/react)["']/
      );
      if (relPath !== "relateNode.ts") {
        expect(src, `${relPath} must not import node:* builtins`).not.toMatch(
          /from\s+["']node:/
        );
      }
    }
  });
});
