# Environment & Runtime Gotchas

## `@relate/relate-wasm`
- **Row shape:** `db.execute()` returns `rows` as objects keyed by column name (not arrays) and `error: null` (not `undefined`) on success.
- **No transactions:** `BEGIN`/`ROLLBACK` is invalid Cypher in WASM; use ephemeral in-memory `new RelateDb()` clones for What-If simulation (see `docs/adr/0001-relate-wasm-ephemeral-clones-for-what-if.md`).
- **Vite bundling:** Keep `@relate/relate-wasm` in `optimizeDeps.exclude` inside `vite.config.ts` so `relate_bg.wasm` resolves cleanly in dev and production builds.
- **Aggregation `ORDER BY`:** Columns referenced in `ORDER BY` after an aggregate (`count(...)`) must appear in the `RETURN` projection.

## `pdfjs-dist` v5
- Import `pdfjs-dist/legacy/build/pdf.mjs` for Node + Browser compatibility.
- In browser builds (`typeof window !== "undefined"`), set `pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString()` before calling `getDocument()`.

## `@xyflow/react` v12
- Controlled nodes must carry explicit numeric `width` and `height` in `src/web/graphLayout.ts`; without them, `<MiniMap />` renders blank.

## `src/web/` Verification & Error Handling
- Surface async UI errors (file upload, parsing, WASM execution) to the user with an actionable next step instead of swallowing them in `try/finally`.
- After editing `src/web/` or `src/core/pdfExtract.ts`, verify in a running dev server (`npm run dev`) that there are zero browser console/page errors, React Flow nodes render with non-zero dimensions, and the modified interaction works end-to-end.
