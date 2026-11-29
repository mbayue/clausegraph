# Environment & Runtime Gotchas

## `@relate/relate-wasm`
- **Row shape:** `db.execute()` returns `rows` as objects keyed by column name (not arrays) and `error: null` (not `undefined`) on success.
- **No transactions:** `BEGIN`/`ROLLBACK` is invalid Cypher in WASM; use ephemeral in-memory `new RelateDb()` clones for What-If simulation (see `docs/adr/0001-relate-wasm-ephemeral-clones-for-what-if.md`).
- **Vite bundling:** Keep `@relate/relate-wasm` in `optimizeDeps.exclude` inside `vite.config.ts` so `relate_bg.wasm` resolves cleanly in dev and production builds.
- **Aggregation `ORDER BY`:** Columns referenced in `ORDER BY` after an aggregate (`count(...)`) must appear in the `RETURN` projection.
- **Parameterized Cypher & WASM lifecycle:** `db.execute(query, paramsJson)` natively supports `$param` binding—prefer `$param` over manual escaping for internal queries, and call `engine.dispose()` (`RelateDb.free()`) when discarding engines or inside `useEffect` cleanups.

## `mammoth` (DOCX Extraction)
- `mammoth`'s Node build (`lib/unzip.js`) accepts `{ buffer }` and rejects `{ arrayBuffer }`, while its browser build accepts `{ arrayBuffer }`. Detect Node via `typeof process !== "undefined" && Boolean(process.versions?.node)` rather than `typeof window === "undefined"`.

## `pdfjs-dist` v5
- Import `pdfjs-dist/legacy/build/pdf.mjs` for Node + Browser compatibility.
- In browser builds (`typeof window !== "undefined"`), set `pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString()` before calling `getDocument()`.

## `@xyflow/react` v12
- Controlled nodes must carry explicit numeric `width` and `height` in `src/web/graphLayout.ts`; without them, `<MiniMap />` renders blank.

## `src/web/` Verification & Error Handling
- Surface async UI errors (file upload, parsing, storage, WASM execution) to the user with an actionable next step instead of swallowing them.
- **Async hydration & `<StrictMode>`:** Capture saved IDs before mount effects and gate persistence writes until IndexedDB hydration finishes so mount effects never overwrite stored state; keep React state updaters pure (never nest `setState` or async storage writes inside an updater).
- **IndexedDB (`src/web/bundleStore.ts`):** Always close `IDBDatabase` in `finally`, attach `tx.onabort` alongside `tx.onerror`, handle `onblocked`/`onversionchange`, and normalize stored records before feeding `seedRelateEngine`.
- After editing `src/web/` or `src/core/pdfExtract.ts`, verify in a running dev server (`npm run dev`) that there are zero browser console/page errors, React Flow nodes render with non-zero dimensions, and the modified interaction works end-to-end.
