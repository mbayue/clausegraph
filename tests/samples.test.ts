import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { extractWordText } from "../src/core/docxExtract.ts";
import { parseContractBundle, type RawDocumentInput } from "../src/core/parser.ts";
import { initRelateNode } from "../src/core/relateNode.ts";
import { seedRelateEngine } from "../src/core/seeder.ts";
import { detectTraps } from "../src/core/traps.ts";
import { extractZipDocuments } from "../src/core/zipExtract.ts";

beforeAll(() => {
  initRelateNode();
});

async function analyzeDocxFolder(folderRel: string) {
  const dir = path.resolve(folderRel);
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".docx"))
    .sort();
  expect(files.length).toBeGreaterThan(0);

  const inputs: RawDocumentInput[] = [];
  for (const filename of files) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(dir, filename)));
    const content = await extractWordText(bytes, filename);
    inputs.push({ filename, content });
  }

  const bundle = parseContractBundle(inputs);
  const engine = seedRelateEngine(bundle);
  try {
    return { bundle, traps: detectTraps(engine, bundle) };
  } finally {
    engine.dispose();
  }
}

describe("Downloadable .docx Sample Packs", () => {
  it("parses public/samples/acme-enterprise/*.docx into all 6 expected traps across 5 categories", async () => {
    const { bundle, traps } = await analyzeDocxFolder("public/samples/acme-enterprise");
    expect(bundle.documents.map((d) => d.id)).toEqual(["MSA", "SOW-2026", "DPA", "ADD1"]);
    expect(traps.map((t) => t.id).sort()).toEqual([
      "CLASH-MSA-4.2-ADD1-3.1",
      "CLASH-MSA-7.1-DPA-3.2",
      "DANGLING-MSA-6.1-MISSING-MSA-8.4",
      "SEMANTIC-MSA-9.1-SOW-2026-5.1",
      "SHADOW-ADD1-2.1-TERM-AFFILIATE-MSA-6.1-MSA-4.2",
      "UNDEF-SOW-2026-2.3-TERM-SUPER_CAP_CLAIM",
    ]);

    const zipBytes = fs.readFileSync(path.resolve("public/samples/acme-enterprise-docx.zip"));
    const zip = await JSZip.loadAsync(zipBytes);
    expect(Object.keys(zip.files).sort()).toEqual([
      "01-acme-msa.docx",
      "02-sow-2026.docx",
      "03-data-processing-addendum.docx",
      "04-addendum-1.docx",
    ]);
  });

  it("parses public/samples/founder-offer/*.docx into all 4 expected traps", async () => {
    const { bundle, traps } = await analyzeDocxFolder("public/samples/founder-offer");
    expect(bundle.documents.map((d) => d.id)).toEqual(["OFFER", "PIIA", "EQUITY"]);
    expect(traps.map((t) => t.id).sort()).toEqual([
      "CLASH-OFFER-5.1-PIIA-4.1",
      "DANGLING-PIIA-2.2-MISSING-OFFER-6.3",
      "SHADOW-EQUITY-3.1-TERM-COMPANY_BUSINESS-PIIA-2.2-OFFER-4.1",
      "UNDEF-EQUITY-2.1-TERM-GOOD_REASON",
    ]);

    const zipBytes = fs.readFileSync(path.resolve("public/samples/founder-offer-docx.zip"));
    const zip = await JSZip.loadAsync(zipBytes);
    expect(Object.keys(zip.files).sort()).toEqual([
      "01-offer-letter.docx",
      "02-piia.docx",
      "03-equity-grant.docx",
    ]);
  });

  it("extracts sample .zip bundles directly via extractZipDocuments and ignores numbered section headings as document titles", async () => {
    const zipBytes = new Uint8Array(
      fs.readFileSync(path.resolve("public/samples/acme-enterprise-docx.zip"))
    );
    const docs = await extractZipDocuments(zipBytes, "acme-enterprise-docx.zip");
    const bundle = parseContractBundle(docs);
    const engine = seedRelateEngine(bundle);
    try {
      const traps = detectTraps(engine, bundle);
      expect(traps).toHaveLength(6);
    } finally {
      engine.dispose();
    }

    // Numbered heading before Doc-ID must NOT overwrite filename fallback title
    const numberedFirst = parseContractBundle([
      {
        filename: "custom-sla.md",
        content: "1.1 Scope\nDoc-ID: CSLA\nServices apply.\n",
      },
    ]);
    expect(numberedFirst.documents[0].title).toBe("custom-sla");

    const emptyZip = await new JSZip().generateAsync({ type: "uint8array" });
    await expect(extractZipDocuments(emptyZip, "empty.zip")).rejects.toThrow(
      /does not contain any supported/
    );
  });
});
