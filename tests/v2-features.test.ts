import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_BUNDLES } from "../src/core/demoBundles.ts";
import { extractWordText } from "../src/core/docxExtract.ts";
import { parseContractBundle } from "../src/core/parser.ts";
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

describe("Word (.docx / .doc) Extraction", () => {
  it("extracts clauses and liability cap from a real .docx ZIP archive", async () => {
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      </Types>`
    );
    zip.file(
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
      </Relationships>`
    );
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>1.1 Limitation of Liability</w:t></w:r></w:p>
          <w:p><w:r><w:t>Provider aggregate liability shall not exceed $150,000.</w:t></w:r></w:p>
        </w:body>
      </w:document>`
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const text = await extractWordText(bytes, "msa.docx");
    expect(text).toContain("1.1 Limitation of Liability");

    const bundle = parseContractBundle([{ filename: "msa.docx", content: text }]);
    expect(bundle.clauses.length).toBe(1);
    expect(bundle.clauses[0].capAmount).toBe(150000);
  });

  it("gives a helpful error for legacy binary OLE2 .doc files even if renamed to .docx", async () => {
    const ole2Bytes = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    await expect(extractWordText(ole2Bytes, "legacy.doc")).rejects.toThrow(
      /Save it as \.docx or \.pdf/i
    );
    await expect(extractWordText(ole2Bytes, "renamed.docx")).rejects.toThrow(
      /Save it as \.docx or \.pdf/i
    );
  });

  it("rejects RTF files disguised as .doc with an actionable error", async () => {
    const rtfBytes = new TextEncoder().encode("{\\rtf1\\ansi This is RTF}");
    await expect(extractWordText(rtfBytes, "fake.doc")).rejects.toThrow(
      /Rich Text Format/i
    );
  });

  it("safely handles special characters in clause IDs and out-of-range search options", () => {
    const bundle = DEMO_BUNDLES[0].build();
    bundle.clauses[0].id = "MSA-1.1\\'quote\\";
    const engine = seedRelateEngine(bundle);
    try {
      const res = runHybridContextSearch(engine, "Affiliate definitions", {
        limit: Number.NaN,
        minScore: -5,
      });
      expect(res.hits.length).toBeGreaterThan(0);
    } finally {
      engine.dispose();
    }
  });
});

