import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { initRelateFromBytes, isRelateInitialized } from "./relateEngine.ts";

export function initRelateNode(): void {
  if (isRelateInitialized()) return;
  const require = createRequire(import.meta.url);
  const pkgEntry = require.resolve("@relate/relate-wasm");
  const wasmPath = path.join(path.dirname(pkgEntry), "relate_bg.wasm");
  const bytes = fs.readFileSync(wasmPath);
  initRelateFromBytes(bytes);
}
