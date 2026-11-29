export async function extractWordText(
  bytes: Uint8Array,
  filename: string
): Promise<string> {
  const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK"
  const isOle2 =
    bytes.length >= 4 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0;

  if (isOle2) {
    throw new Error(
      `Legacy binary Word (.doc) file "${filename}" is not supported offline. Save it as .docx or .pdf in Word or Google Docs and re-upload.`
    );
  }

  if (!isZip) {
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes).trim();
    if (/^\{\\rtf/i.test(decoded)) {
      throw new Error(
        `Rich Text Format (RTF) file "${filename}" is not supported offline. Save it as .docx or .pdf and re-upload.`
      );
    }
    if (/\.doc$/i.test(filename)) {
      if (!decoded) {
        throw new Error(`No readable text found in "${filename}".`);
      }
      return decoded;
    }
  }

  const mammoth = await import("mammoth");
  const extract = mammoth.extractRawText ?? mammoth.default?.extractRawText;
  if (!extract) {
    throw new Error("DOCX extractor (mammoth) failed to load.");
  }

  const isNodeRuntime =
    typeof process !== "undefined" &&
    Boolean(process.versions?.node) &&
    typeof Buffer !== "undefined";

  const input = isNodeRuntime
    ? { buffer: Buffer.from(bytes) }
    : {
        arrayBuffer: bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ) as ArrayBuffer,
      };

  const result = await extract(input);
  const text = (result.value ?? "").trim();
  if (!text) {
    return "(No readable text found in Word document.)";
  }
  return text;
}
