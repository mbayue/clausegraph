import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { ACME_RAW_DOCS, FOUNDER_RAW_DOCS } from "../src/core/demoBundles.ts";
import type { RawDocumentInput } from "../src/core/parser.ts";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function markdownToCleanLines(markdown: string): Array<{ text: string; kind: "h1" | "h2" | "meta" | "body" }> {
  const out: Array<{ text: string; kind: "h1" | "h2" | "meta" | "body" }> = [];
  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("# ")) {
      out.push({ text: line.slice(2).trim(), kind: "h1" });
    } else if (line.startsWith("## ")) {
      out.push({ text: line.slice(3).trim(), kind: "h2" });
    } else if (/^(?:Doc-ID|Precedence|Parties):/i.test(line)) {
      out.push({ text: line, kind: "meta" });
    } else {
      out.push({ text: line, kind: "body" });
    }
  }
  return out;
}

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCUMENT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:rPr><w:sz w:val="22"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:pPr><w:spacing w:before="120" w:after="120"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="32"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:pPr><w:spacing w:before="200" w:after="80"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="24"/></w:rPr>
  </w:style>
</w:styles>`;

function buildDocumentXml(content: string): string {
  const lines = markdownToCleanLines(content);
  const paragraphs = lines
    .map(({ text, kind }) => {
      const pStyle =
        kind === "h1"
          ? `<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>`
          : kind === "h2"
            ? `<w:pPr><w:pStyle w:val="Heading2"/></w:pPr>`
            : "";
      const rPr = kind === "meta" ? `<w:rPr><w:color w:val="475569"/><w:sz w:val="20"/></w:rPr>` : "";
      return `<w:p>${pStyle}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs}
    <w:sectPr/>
  </w:body>
</w:document>`;
}

async function createDocxBuffer(markdownContent: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES_XML);
  zip.folder("_rels")?.file(".rels", RELS_XML);
  const word = zip.folder("word");
  word?.file("document.xml", buildDocumentXml(markdownContent));
  word?.file("styles.xml", STYLES_XML);
  word?.folder("_rels")?.file("document.xml.rels", DOCUMENT_RELS_XML);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function generatePack(folderName: string, zipName: string, docs: RawDocumentInput[]) {
  const outRoot = path.resolve("public/samples");
  const folder = path.join(outRoot, folderName);
  fs.mkdirSync(folder, { recursive: true });

  const bundleZip = new JSZip();
  for (const doc of docs) {
    const docxName = doc.filename.replace(/\.md$/i, ".docx");
    const buf = await createDocxBuffer(doc.content);
    fs.writeFileSync(path.join(folder, docxName), buf);
    bundleZip.file(docxName, buf);
  }
  const bundleZipBuf = await bundleZip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  fs.writeFileSync(path.join(outRoot, zipName), bundleZipBuf);
}

async function main() {
  await generatePack("acme-enterprise", "acme-enterprise-docx.zip", ACME_RAW_DOCS);
  await generatePack("founder-offer", "founder-offer-docx.zip", FOUNDER_RAW_DOCS);
  console.log("Generated sample .docx files and .zip packs in public/samples/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
