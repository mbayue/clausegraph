# ClauseGraph

**Local-First Multi-Document Contract & Fine-Print Contradiction Detective — powered by Relate by Neo4j (`@relate/relate-wasm`).**

ClauseGraph parses multi-document legal bundles (MSA + SOW + DPA + Addenda, or Offer Letter + PIIA + Equity Grant) into a deterministic structural knowledge graph, runs **Relate Cypher + Vector Search** to expose cross-document traps, and provides interactive **What-If Redline Simulation** in ephemeral in-memory `RelateDb` clones—100% locally in your browser or terminal, with zero cloud uploads or API keys.

---

## Why ClauseGraph? (Why Not Just Paste Into an LLM?)

1. **Deterministic Structural Graph + Cypher + Vector Proof:** Instead of asking an LLM to guess `CONFLICTS_WITH` edges, ClauseGraph parses documents into `Document` (with `precedence`), `Clause` (`cap_amount`, `notice_days`, `governing_law`, `embedding`), `DefinedTerm`, `Deadline`, and `MissingSection` nodes linked by `CONTAINS`, `DEFINES`, `USES_TERM`, `CITES`, `CITES_MISSING`, and `AMENDS`. Every Trap is backed by an inspectable, editable Relate Cypher or `db.index.vector.queryNodes` query.
2. **Zero-Install Browser WASM Workbench + Local CLI / MCP:** Runs `@relate/relate-wasm` natively in both Node.js and the browser. Judges and users can download sample `.docx`/`.zip` packs (from the Samples menu) or drag-and-drop private `.md`, `.txt`, `.pdf`, `.docx`, or `.zip` contracts with zero server setup; bundles persist in IndexedDB across reloads—or export `.cypher` seeds for `relate serve` MCP workflows.
3. **Interactive "What-If Redline" Simulation:** Strike an addendum clause, revert an amended `DefinedTerm`, or adjust a liability cap / notice period. ClauseGraph spins up an ephemeral in-memory `new RelateDb()` clone, re-runs all 5 trap detectors, and computes the exact delta (e.g., *"1 Shadow Override resolved · 1 new Dangling Citation introduced"*) plus a copyable Markdown Surgical Redline Memo.

---

## The 5-Trap Relate Suite

| Trap Category | Severity | How Relate Catches It |
| :--- | :---: | :--- |
| **Shadow Definition Override** | `CRITICAL` | Multi-hop Cypher: `(a:Clause)-[:AMENDS]->(t:DefinedTerm)<-[:USES_TERM]-(c:Clause)-[:CITES]->(target:Clause)` |
| **Precedence Clash** | `CRITICAL` / `HIGH` | Cross-tier Cypher comparing `cap_amount`, `notice_days`, and `governing_law` where `d1.precedence < d2.precedence` without an `AMENDS` edge |
| **Dangling Citation** | `HIGH` | Structural Cypher matching `(:Clause)-[:CITES_MISSING]->(:MissingSection)` (including citations broken live during What-If Simulation) |
| **Silent Semantic Contradiction** | `MEDIUM` | Hybrid Relate Vector Search (`CALL db.index.vector.queryNodes('clause_vec', 4, $vec)`) + Cypher edge exclusion + obligation polarity check |
| **Undefined Term Risk** | `MEDIUM` | Cypher matching `(:Clause)-[:USES_TERM]->(t:DefinedTerm) WHERE NOT (:Clause)-[:DEFINES]->(t)` |

---

## Optional AI (off by default)

Trap detection is always deterministic Relate Cypher + vector search. Two opt-in extras never create or hide a Trap:

- **384d neural embeddings:** toggle `64d` / `384d` in the workbench to use local MiniLM (`Xenova/all-MiniLM-L6-v2`, in-browser ONNX, ~23 MB cached). The choice and computed vectors persist across reloads.
- **Grounded Trap Advisory:** plain-English brief and suggested redline from Local Ollama, an OpenAI-compatible provider, or Anthropic Claude (BYOK; key stays in `sessionStorage`; only the Trap's involved clauses are sent).

See [ADR-0003](./docs/adr/0003-optional-grounded-ai-layer.md).

---

## Local Setup

**Prerequisites:** Node.js 20+ (verified on Node 24 + Windows; no Python or native database server required).

```bash
git clone <your-repo-url>
cd clausegraph
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

---

## CLI & `relate serve` MCP Usage

Analyze a built-in demo bundle or your own local folder of `.md`, `.txt`, or `.pdf` contracts offline:

```bash
# Analyze the built-in 4-document Acme Cloud Enterprise Deal
npm run cli -- analyze --demo acme

# Analyze your own local contract folder
npm run cli -- analyze ./path/to/contracts

# Run arbitrary live Cypher against a bundle
npm run cli -- query --demo acme "MATCH (d:Document) RETURN d.id AS doc, d.precedence AS tier ORDER BY d.precedence"

# Export portable bundle.json + seed.cypher (for browser upload or 'relate serve' MCP)
npm run cli -- export --demo acme --out ./exported-acme
```

See [docs/mcp-setup.md](./docs/mcp-setup.md) for connecting exported `.cypher` seeds to `relate serve` for AI agent redlining.

---

## Running Tests & Production Build

```bash
npm run check            # tsc --noEmit + Vitest + production build (the verification gate)
npm test                 # Vitest unit & live Relate WASM integration tests
npm run build            # Type-checks and builds the static workbench into dist/
npm run generate:samples # Regenerates the .docx/.zip packs in public/samples/
```

---

## Architecture & Docs

- `src/core/` — Isomorphic TypeScript domain: deterministic parser, 64-dim local semantic embedder plus optional 384-dim MiniLM profile, Relate WASM adapter, Cypher seeder, 5-trap detector suite, What-If simulator, and built-in demo bundles.
- `src/cli/` — Local Node.js CLI (`analyze`, `export`, `query`).
- `src/web/` — React 19 + Vite + React Flow Forensic Legal Dossier workbench with Live Relate Cypher Console, responsive down to mobile (Traps / Graph / Inspector panes).
- [GLOSSARY.md](./GLOSSARY.md) — Canonical domain vocabulary.
- [docs/adr/](./docs/adr/) — Architectural Decision Records.

---

## License

MIT
