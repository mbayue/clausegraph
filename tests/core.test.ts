import { describe, expect, it, beforeAll } from "vitest";
import { RelateEngine } from "../src/core/relateEngine.ts";
import { initRelateNode } from "../src/core/relateNode.ts";
import { cosineSimilarity, embedText, EMBEDDING_DIM } from "../src/core/embedder.ts";
import { parseContractBundle } from "../src/core/parser.ts";

beforeAll(() => {
  initRelateNode();
});

describe("RelateEngine (Node WASM)", () => {
  it("executes Cypher create, multi-hop match, vector search, and renderResult", () => {
    const engine = new RelateEngine();
    const seed = `
      CREATE (d1:Document {id: 'MSA', precedence: 1})
      CREATE (c1:Clause {id: 'MSA-1', title: 'Liability', embedding: [1.0, 0.0, 0.0, 0.0]})
      CREATE (c2:Clause {id: 'MSA-2', title: 'Indemnity', embedding: [0.95, 0.05, 0.0, 0.0]})
      CREATE (d1)-[:CONTAINS]->(c1)
      CREATE (c2)-[:CITES]->(c1)
    `;
    const errs = engine.executeScript(seed).filter((r) => r.error);
    expect(errs).toEqual([]);

    const rows = engine.queryRows<{ src: string; dst: string }>(
      `MATCH (a:Clause)-[:CITES]->(b:Clause) RETURN a.id AS src, b.id AS dst`
    );
    expect(rows).toEqual([{ src: "MSA-2", dst: "MSA-1" }]);

    const idx = engine.execute(
      `CREATE VECTOR INDEX test_vec FOR (c:Clause) ON (c.embedding) OPTIONS {indexConfig: {\`vector.dimensions\`: 4, \`vector.similarity_function\`: 'cosine'}}`
    );
    expect(idx.error).toBeNull();

    const vecRows = engine.queryRows<{ id: string; score: number }>(
      `CALL db.index.vector.queryNodes('test_vec', 2, [1.0, 0.0, 0.0, 0.0]) YIELD node, score RETURN node.id AS id, score`
    );
    expect(vecRows.length).toBe(2);
    expect(vecRows[0].id).toBe("MSA-1");

    const { rendered } = engine.executeAndRender(`MATCH (a)-[r]->(b) RETURN a, r, b`);
    expect(rendered.graph?.nodes.length).toBeGreaterThan(0);
  });
});

describe("Local Semantic Embedder", () => {
  it("produces normalized 64-dim vectors with higher similarity for related legal topics", () => {
    const vBreachA = embedText("Data Breach Notification: Vendor must notify Customer within 72 hours of any security incident.");
    const vBreachB = embedText("Security Incident Notice: Provider shall report unauthorized personal data disclosure within 24 hours.");
    const vGoverning = embedText("Governing Law: This agreement is governed by the laws of the State of Delaware.");

    expect(vBreachA.length).toBe(EMBEDDING_DIM);
    const simRelated = cosineSimilarity(vBreachA, vBreachB);
    const simUnrelated = cosineSimilarity(vBreachA, vGoverning);

    expect(simRelated).toBeGreaterThan(0.65);
    expect(simRelated).toBeGreaterThan(simUnrelated + 0.3);
  });
});

describe("Deterministic Contract Parser", () => {
  it("extracts documents, clauses, defined terms, citations, missing sections, and amendments", () => {
    const bundle = parseContractBundle([
      {
        filename: "msa.md",
        content: `# Master Services Agreement
Doc-ID: MSA
Precedence: 1
Parties: Acme Cloud Inc. (Provider); Northstar Retail LLC (Customer)

## 1.1 Definitions
"Affiliate" means any entity directly controlled by Customer.

## 4.2 Limitation of Liability
Provider's aggregate liability shall not exceed $100,000. Customer must give 30 days written notice.

## 6.1 Indemnification
Provider shall defend Customer and any Affiliate against third-party claims, subject to Section 4.2 and Section 8.4.
`,
      },
      {
        filename: "addendum-1.md",
        content: `# Addendum 1
Doc-ID: ADD1
Precedence: 3

## 2.1 Expanded Affiliate Definition
This Addendum amends the definition of "Affiliate". "Affiliate" means any entity controlled by, controlling, or under common control with Customer or its resellers.
`,
      },
    ]);

    expect(bundle.documents.map((d) => d.id)).toEqual(["MSA", "ADD1"]);
    expect(bundle.clauses.length).toBe(4);
    expect(bundle.clauses.find((c) => c.id === "MSA-4.2")?.capAmount).toBe(100000);
    expect(bundle.clauses.find((c) => c.id === "MSA-4.2")?.noticeDays).toBe(30);
    expect(bundle.definedTerms.some((t) => t.name === "Affiliate")).toBe(true);
    expect(bundle.amendments.some((a) => a.fromClauseId === "ADD1-2.1" && a.targetType === "DefinedTerm")).toBe(true);
    expect(bundle.citations.some((c) => c.fromClauseId === "MSA-6.1" && c.toClauseId === "MSA-4.2")).toBe(true);
    expect(bundle.missingSections.some((m) => m.sectionId === "8.4")).toBe(true);
  });
});
