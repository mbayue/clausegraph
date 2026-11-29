import JSZip from "jszip";
import { extractWordText } from "./docxExtract.ts";
import type { RawDocumentInput } from "./parser.ts";
import { extractPdfText } from "./pdfExtract.ts";

export async function extractZipDocuments(
  zipBytes: Uint8Array,
  archiveName: string
): Promise<RawDocumentInput[]> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBytes);
  } catch {
    throw new Error(`Unable to read ZIP archive "${archiveName}". Ensure the file is not corrupted.`);
  }

  const entryNames = Object.keys(zip.files)
    .filter((name) => {
      const entry = zip.files[name];
      if (!entry || entry.dir) return false;
      const base = name.split("/").pop() ?? "";
      if (!base || base.startsWith(".") || name.startsWith("__MACOSX/")) return false;
      return /\.(?:docx?|pdf|md|txt)$/i.test(base);
    })
    .sort();

  if (entryNames.length === 0) {
    throw new Error(
      `Archive "${archiveName}" does not contain any supported contract documents (.docx, .pdf, .md, or .txt).`
    );
  }

  const docs: RawDocumentInput[] = [];
  for (const name of entryNames) {
    const baseName = name.split("/").pop() ?? name;
    const entry = zip.files[name];
    if (/\.pdf$/i.test(baseName)) {
      const bytes = await entry.async("uint8array");
      docs.push({ filename: baseName, content: await extractPdfText(bytes) });
    } else if (/\.docx?$/i.test(baseName)) {
      const bytes = await entry.async("uint8array");
      docs.push({ filename: baseName, content: await extractWordText(bytes, baseName) });
    } else {
      const content = await entry.async("string");
      docs.push({ filename: baseName, content });
    }
  }

  return docs;
}
