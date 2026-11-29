# ClauseGraph — Agent & Developer Guide

Read `GLOSSARY.md` for canonical domain terminology and `docs/adr/` for key architectural decisions before modifying code.

## Commands
- `npm test` — Run Vitest unit & integration suite (includes live `@relate/relate-wasm` Cypher & vector tests).
- `npm run dev` — Start Vite web workbench.
- `npm run build` — Type-check and build production web bundle.
- `npm run cli -- <args>` — Run the Node.js CLI (`analyze`, `export`, `query`).

## Architecture Boundaries
- `src/core/` — Pure TypeScript domain, deterministic parser, local embedder, Relate WASM graph engine, 5-trap Cypher/vector suite, What-If simulator, and built-in demo bundles. Zero DOM/React imports; runs identically in Node.js and the browser.
- `src/cli/` — Node.js CLI wrapper around `src/core/` (file I/O, PDF extraction, colorized terminal reports, `.cypher`/JSON export for `relate serve`).
- `src/web/` — React + Vite + React Flow interactive Forensic Legal Dossier running `@relate/relate-wasm` directly in-browser.
