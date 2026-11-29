# Environment & Runtime Gotchas

Library quirks, Windows shell nuances, and UI verification procedures. For review judgement rules (modal focus, AI security, React/IndexedDB lifecycle), see `CODING_STANDARDS.md`; mechanical UI & import checks live in `tests/regression.test.ts`.

## `@relate/relate-wasm`
- **Row shape:** `db.execute()` returns `rows` as objects keyed by column name (not arrays) and `error: null` (not `undefined`) on success.
- **No transactions:** `BEGIN`/`ROLLBACK` is invalid Cypher in WASM; use ephemeral in-memory `new RelateDb()` clones for What-If simulation (see `docs/adr/0001-relate-wasm-ephemeral-clones-for-what-if.md`).
- **Vite bundling:** Keep `@relate/relate-wasm` in `optimizeDeps.exclude` inside `vite.config.ts` so `relate_bg.wasm` resolves cleanly in dev and production builds.
- **Aggregation `ORDER BY`:** Columns referenced in `ORDER BY` after an aggregate (`count(...)`) must appear in the `RETURN` projection.
- **Stale WASM pointers:** `RelateEngine` tracks disposal (`ensureActive()`) so calls on freed WASM handles fail loudly rather than corrupting memory.

## `@huggingface/transformers` & ORT WASM
- **Dead >25 MiB WASM asset in `dist/`:** `transformers.web.js` imports `onnxruntime-web/webgpu` with static `new URL("ort-wasm-simd-threaded.asyncify.wasm", import.meta.url)` references, causing Vite to emit a 26.86 MB `.wasm` file (> Cloudflare Pages' 25 MiB limit) even though runtime `wasmPaths` defaults to `cdn.jsdelivr.net`. Keep `omitUnusedOrtWasmPlugin()` in `vite.config.ts`.
- **Serialized inference queue:** Serialize `extractor(...)` calls in `src/core/neuralEmbedder.ts` (`enqueueInference`) and maintain a progress-listener `Set` across cached `loadNeuralEmbedder` calls so rapid bundle/profile switches never contend on a single WASM session or drop progress callbacks.

## `mammoth` (DOCX Extraction)
- `mammoth`'s Node build (`lib/unzip.js`) accepts `{ buffer }` and rejects `{ arrayBuffer }`, while its browser build accepts `{ arrayBuffer }`. Detect Node via `typeof process !== "undefined" && Boolean(process.versions?.node)` rather than `typeof window === "undefined"`.

## `pdfjs-dist` v5
- Import `pdfjs-dist/legacy/build/pdf.mjs` for Node + Browser compatibility.
- In browser builds (`typeof window !== "undefined"`), set `pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString()` before calling `getDocument()`.

## `@xyflow/react` v12
- Controlled nodes must carry explicit numeric `width` and `height` in `src/web/graphLayout.ts`; without them, `<MiniMap />` renders blank.

## Neural Vector Cache (`src/web/neuralVectorStore.ts`)
- Stored in a separate IndexedDB (`clausegraph-neural-vectors`) from `bundleStore` so bundle schemas remain decoupled.
- `App.tsx` passes `${title}\u0000${body}` as the key and `neuralVectorStore.ts` prefixes `${MODEL_TAG}\u0000`, so cache keys are SHA-256 digests of `${MODEL_TAG}\u0000${title}\u0000${body}` (distinct from the space-joined `${title} ${body}` string sent to `embedTextsNeural`); bump `MODEL_TAG` whenever the model, quantization, or embed text format changes.
- Cached vectors only skip clause re-embedding on reload; Hybrid Context Search in `384d` mode still calls `embedQueryNeural` and requires the MiniLM model.

## Windows PowerShell & Browser Verification
- **PowerShell `NativeCommandError`:** `npm run check`, `vitest`, and `vercel` write warnings/progress to stderr, which PowerShell 5 treats as exit code 1. Wrap checks in `cmd /c "npm run check 2>&1"` (or `cmd /c "vercel ... 2>&1"`) when running from PowerShell.
- **Playwright / `browse` MCP uploads & extensions:** `input.setInputFiles` rejects workspace paths outside `%TEMP%`; trigger uploads inside `page.evaluate` via `fetch('/samples/...')` + `DataTransfer` `change` events. Disable extensions like Dark Reader before capturing UI screenshots.
- **UI check bar:** After editing `src/web/` or `src/core/pdfExtract.ts`, verify in `npm run dev` that there are zero console/page errors, React Flow nodes render with positive dimensions, and the modified interaction works end-to-end.
