# ClauseGraph

Read `GLOSSARY.md` for canonical domain terminology and `docs/adr/` for architectural decisions before modifying code.

**Gotchas & UI verification** (`docs/gotchas.md`): read before touching `@relate/relate-wasm`, `pdfjs-dist`, `@xyflow/react`, or `src/web/`.

**Code review standards** (`CODING_STANDARDS.md`): read during independent code review.

**Verification gate:** run `npm run check` before finishing any change.

**Feature completion loop:** after implementing each feature, run **independent code review → independent reverification of review findings → fix verified findings + `npm run check` → retro**.

## Architecture Boundaries
- `src/core/` — Isomorphic domain, parser, local embedder, Relate WASM engine, 5-trap suite, What-If simulator, and demo bundles. Node-only WASM boot is isolated in `src/core/relateNode.ts` (enforced by `tests/regression.test.ts`).
- `src/cli/` — Node.js CLI wrapper around `src/core/`.
- `src/web/` — React + Vite + React Flow workbench running `@relate/relate-wasm` in-browser.
