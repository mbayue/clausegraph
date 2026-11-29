# Environment & Runtime Gotchas

## `@relate/relate-wasm`
- **Row shape:** `db.execute()` returns `rows` as objects keyed by column name (not arrays) and `error: null` (not `undefined`) on success.
- **No transactions:** `BEGIN`/`ROLLBACK` is invalid Cypher in WASM; use ephemeral in-memory `new RelateDb()` clones for What-If simulation (see `docs/adr/0001-relate-wasm-ephemeral-clones-for-what-if.md`).
- **Vite bundling:** Keep `@relate/relate-wasm` in `optimizeDeps.exclude` inside `vite.config.ts` so `relate_bg.wasm` resolves cleanly in dev and production builds.
- **Aggregation `ORDER BY`:** Columns referenced in `ORDER BY` after an aggregate (`count(...)`) must appear in the `RETURN` projection.
- **Parameterized Cypher & WASM lifecycle:** `db.execute(query, paramsJson)` natively supports `$param` binding—prefer `$param` over manual escaping for internal queries, and call `engine.dispose()` (`RelateDb.free()`) when discarding engines or inside `useEffect` cleanups. `RelateEngine` marks itself disposed (`ensureActive()`) so stale references fail loudly instead of calling freed WASM pointers.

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

## Optional AI Provider Security & Parsing (`src/core/ai/advisory.ts`, `src/web/components/AiSettingsModal.tsx`)
- **Transport security & URL credentials:** Require `https://` for all external BYOK endpoints (allowing `http://` only for strict `localhost`/`127.0.0.1`/`::1`/`[::1]` hostnames) and reject URLs containing embedded `username`/`password` credentials.
- **LLM JSON extraction:** Local/Ollama models may include curly braces in conversational preambles (e.g. `Note for {MSA-4.2}: {...}`); extract JSON via balanced-brace scanning that skips string literals rather than `indexOf("{")` / `lastIndexOf("}")`, and normalize bare `http://localhost:11434` Ollama origins to `/v1/chat/completions`.
- **Modals & timers:** Add `noValidate` when forms show custom inline validation, trap `Tab` focus inside `role="dialog" aria-modal="true"`, return focus on close only after tracking `wasOpenRef` (so initial mount with `open={false}` never steals focus), and clear clipboard/transient UI feedback timers via refs on unmount.

## `src/web/` Verification & Error Handling
- **WCAG AA contrast on tinted surfaces:** `#64748B` on `#F6F8FA` (`4.47:1`) and `#DC2626` on `#EFF3F8` (`4.33:1`) / `#FEF2F2` (`4.42:1`) fall under `4.5:1`; prefer `#475569` (`> 7:1`) for muted text and `#B91C1C` (`> 5.8:1`) for red error/critical labels on light and tinted surfaces.
- **Centering inside scrollable containers:** Never use `flex items-center justify-center` directly on an `overflow-y-auto` container; when content height shrinks below viewport height, `items-center` clips the top above `scrollTop = 0`. Put `flex` on the scroll container and `my-auto mx-auto` on the inner child.
- **Container queries for grid cards in multi-pane layouts:** Prefer `@container` on `<main>` + `@lg:grid-cols-2` over viewport `md:grid-cols-2` so sidebars don't crush cards at `1024px`.
- **Custom `<CustomSelect />` dropdowns:** Portal open `<ul role="listbox">` to `document.body` (checking both trigger & list refs in outside `pointerdown`) so modal `overflow-y-auto` never clips menus; measure rendered `offsetWidth` and clamp `left`/`maxWidth` inside `window.innerWidth - margin` so wide dropdowns stay within narrow mobile viewports; remove `tabIndex` and prevent mousedown default on `<ul>` so scrollbar/padding clicks never steal combobox focus from `Escape` handlers.
- Surface async UI errors (file upload, parsing, storage, WASM execution) to the user with an actionable next step instead of swallowing them.
- **Async hydration & `<StrictMode>`:** Capture saved IDs before mount effects and gate persistence writes until IndexedDB hydration finishes so mount effects never overwrite stored state; keep React state updaters pure (never nest `setState` or async storage writes inside an updater).
- **Neural vector cache (`src/web/neuralVectorStore.ts`):** Separate IndexedDB from `bundleStore` (no schema bump); best-effort, never throws. Cache key is a SHA-256 of model tag + clause text (no raw text as keys), so bump `MODEL_TAG` if the embedder, quantization, or embed text format (`${title} ${body}`) changes. The embedding profile choice lives in `localStorage` (`clausegraph.embeddingProfile`) and is written only from the user's 64d/384d toggle handlers, never from the failure fallback, so a transient offline error doesn't drop the 384d preference; component state alone resets on reload. Neural search still needs the model (cached vectors only skip clause re-embedding).
- **IndexedDB (`src/web/bundleStore.ts`):** Always close `IDBDatabase` in `finally`, attach `tx.onabort` alongside `tx.onerror`, handle `onblocked`/`onversionchange`, and normalize stored records before feeding `seedRelateEngine`.
- After editing `src/web/` or `src/core/pdfExtract.ts`, verify in a running dev server (`npm run dev`) that there are zero browser console/page errors, React Flow nodes render with non-zero dimensions, and the modified interaction works end-to-end.
