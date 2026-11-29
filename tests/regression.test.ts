import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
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

function collectFilesWithExt(baseDir: string, ext: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(ext)) {
        out.push(path.relative(baseDir, full).replace(/\\/g, "/"));
      }
    }
  };
  walk(baseDir);
  return out;
}

function collectModuleSpecifiers(fileName: string, src: string): string[] {
  const sf = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const specifiers: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
      node.arguments.length > 0 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specifiers;
}

function expandClassNameVariants(expr: ts.Expression): string[] {
  if (ts.isParenthesizedExpression(expr)) {
    return expandClassNameVariants(expr.expression);
  }
  if (ts.isStringLiteralLike(expr)) {
    return [expr.text];
  }
  if (ts.isConditionalExpression(expr)) {
    return [
      ...expandClassNameVariants(expr.whenTrue),
      ...expandClassNameVariants(expr.whenFalse),
    ];
  }
  if (ts.isBinaryExpression(expr)) {
    if (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      return ["", ...expandClassNameVariants(expr.right)];
    }
    if (expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = expandClassNameVariants(expr.left);
      const right = expandClassNameVariants(expr.right);
      return left.flatMap((l) => right.map((r) => `${l} ${r}`)).slice(0, 32);
    }
  }
  if (ts.isTemplateExpression(expr)) {
    let acc = [expr.head.text];
    for (const span of expr.templateSpans) {
      const inner = expandClassNameVariants(span.expression);
      const tail = span.literal.text;
      acc = acc.flatMap((prefix) => inner.map((mid) => `${prefix} ${mid} ${tail}`)).slice(0, 32);
    }
    return acc;
  }
  return [""];
}

function collectClassNameAttributes(fileName: string, src: string): string[][] {
  const sf = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const attrs: string[][] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isJsxAttribute(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "className" &&
      node.initializer
    ) {
      if (ts.isStringLiteral(node.initializer)) {
        attrs.push([node.initializer.text]);
      } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        attrs.push(expandClassNameVariants(node.initializer.expression));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return attrs;
}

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
    for (const relPath of collectFilesWithExt(coreDir, ".ts")) {
      const src = fs.readFileSync(path.join(coreDir, relPath), "utf8");
      const specifiers = collectModuleSpecifiers(relPath, src);
      for (const spec of specifiers) {
        expect(spec, `${relPath} must not import React or React Flow`).not.toMatch(
          /^(?:react|react-dom|@xyflow\/react)(?:\/|$)/
        );
        if (relPath !== "relateNode.ts") {
          expect(spec, `${relPath} must not import node:* builtins`).not.toMatch(/^node:/);
        }
      }
    }
  });

  it("bans low-contrast text-[#64748B] and text-[#DC2626] in src/web/**/*.tsx", () => {
    const webDir = path.resolve("src/web");
    for (const relPath of collectFilesWithExt(webDir, ".tsx")) {
      const src = fs.readFileSync(path.join(webDir, relPath), "utf8");
      expect(
        src,
        `${relPath} must use #475569 or #B91C1C instead of low-contrast text-[#64748B] / text-[#DC2626]`
      ).not.toMatch(/\btext-\[#(?:64748B|DC2626)\]/i);
    }
  });

  it("bans overflow-y-auto + items-center on the same element in src/web/**/*.tsx", () => {
    const webDir = path.resolve("src/web");
    for (const relPath of collectFilesWithExt(webDir, ".tsx")) {
      const src = fs.readFileSync(path.join(webDir, relPath), "utf8");
      for (const variants of collectClassNameAttributes(relPath, src)) {
        for (const variant of variants) {
          const hasOverflowY = /\boverflow-y-auto\b/.test(variant);
          const hasItemsCenter = /\bitems-center\b/.test(variant);
          expect(
            hasOverflowY && hasItemsCenter,
            `${relPath} must not combine overflow-y-auto and items-center (use my-auto on the child instead): "${variant}"`
          ).toBe(false);
        }
      }
    }
  });
});
