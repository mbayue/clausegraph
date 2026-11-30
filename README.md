<p align="center">
  <img src="public/favicon.svg" alt="ClauseGraph icon" width="56" height="56" />
</p>

<h1 align="center">ClauseGraph</h1>

<p align="center">
  <strong>Local-first multi-document contract & fine-print contradiction workbench powered by <a href="https://github.com/relatedb/relate">Relate by Neo4j</a> (<code>@relate/relate-wasm</code>).</strong>
</p>

<p align="center">
  <a href="https://clausegraph.bayue.my.id">Live Workbench</a> •
  <a href="#features">Features</a> •
  <a href="#the-5-trap-relate-suite">5-Trap Suite</a> •
  <a href="#how-it-uses-relate">How It Uses Relate</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#quick-start">Quick Start</a> •
  <a href="#cli--relate-serve-mcp">CLI &amp; MCP</a> •
  <a href="#development">Development</a>
</p>

ClauseGraph parses multi-document contract sets (MSA, SOW, DPA, Order Addenda, or Offer Letter, PIIA, and Equity Grant) into a deterministic structural knowledge graph, runs **Relate Cypher + HNSW vector search** to catch hidden cross-document traps, and simulates **What-If redlines** in ephemeral in-memory `RelateDb` clones—100% locally in your browser or terminal.

![ClauseGraph Workbench inspecting an Acme Cloud Enterprise contract bundle](docs/workbench.png)

---

## Features

- **100% Client-Side Relate WASM:** Runs `@relate/relate-wasm` natively in both the browser and Node.js with zero backend uploads.
- **Multi-Format Ingestion & Persistence:** Drop `.md`, `.txt`, `.pdf`, `.docx`, `.zip` archives, or exported `.json` bundles directly into the workbench; uploaded deals persist across reloads in IndexedDB.
- **5-Trap Cypher & Vector Suite:** Every Trap is backed by an inspectable, runnable Cypher or `db.index.vector.queryNodes` proof rather than black-box LLM guessing.
- **Ephemeral What-If Simulation:** Strike a clause, revert an amended `DefinedTerm`, or override a liability cap, notice period, or governing law. ClauseGraph spins up an isolated `new RelateDb()` clone, re-runs all 5 detectors, reports resolved vs. newly introduced breakage, and exports a copyable Markdown Surgical Redline Memo.
- **Hybrid Search, Tier Controls & Cypher Console:** Search clauses with Relate `clause_vec` similarity + structural links, inspect conflicting multi-tier clauses side by side, tune live document precedence tiers, and query the graph directly in the Cypher console.
- **Dual Local Embedding Profiles (`64d` / `384d`):** Instant zero-download `64d` deterministic semantic embeddings, or opt-in in-browser `384d` MiniLM ONNX embeddings persisted in IndexedDB.
- **Portable CLI & `relate serve` MCP Export:** Analyze contracts offline from the terminal, run ad-hoc Cypher queries, or export `bundle.json` + `seed.cypher` for `relate serve` MCP workflows.

> [!TIP]
> Want to try it immediately without preparing files? Open [**clausegraph.bayue.my.id**](https://clausegraph.bayue.my.id) and click **Load in workbench** on either built-in Word sample pack (fetches and parses the real `.docx` `.zip` in-browser), or click **Download .zip** to test drag-and-drop from scratch.

---

## The 5-Trap Relate Suite

| Trap Category | Severity | How Relate Detects It |
| :--- | :---: | :--- |
| **Shadow Definition Override** | `CRITICAL` | Multi-hop Cypher: `(dAmend:Document)-[:CONTAINS]->(a:Clause)-[:AMENDS]->(t:DefinedTerm)<-[:USES_TERM]-(c:Clause)<-[:CONTAINS]-(dBase:Document)` (`dAmend.precedence >= dBase.precedence`), with `OPTIONAL MATCH (c)-[:CITES]->(downstream:Clause)` |
| **Precedence Clash** | `CRITICAL` / `HIGH` | Cross-tier Cypher matching differing `cap_amount`, `notice_days`, or `governing_law` on the same topic where `d1.precedence < d2.precedence` and `NOT (c2)-[:AMENDS]->(c1)` |
| **Dangling Citation** | `HIGH` | Structural Cypher matching `(:Clause)-[:CITES_MISSING]->(:MissingSection)`, catching missing sections statically and during live What-If strikes |
| **Silent Semantic Contradiction** | `MEDIUM` | Hybrid HNSW vector query `CALL db.index.vector.queryNodes('clause_vec', 4, [...])` across documents, filtered by missing `AMENDS`/`CITES` edges and differing `cap_amount`/`notice_days`/`governing_law` or opposing obligation polarity |
| **Undefined Term Risk** | `MEDIUM` | Structural Cypher matching `(:Clause)-[:USES_TERM]->(t:DefinedTerm) WHERE NOT (:Clause)-[:DEFINES]->(t)` |

---

## How it uses Relate

- **Relate mode:** **In memory** — `@relate/relate-wasm` runs locally in both the browser workbench and Node.js CLI via [`src/core/relateEngine.ts`](./src/core/relateEngine.ts) (with Node WASM boot isolated in [`src/core/relateNode.ts`](./src/core/relateNode.ts)).
- **Why this mode:** Confidential contracts should never leave a user's machine. Running Relate in memory enables zero-backend browser and terminal execution, powers multi-hop Cypher trap queries and HNSW `clause_vec` vector search locally, and lets What-If simulations spin up isolated ephemeral `new RelateDb()` clones ([ADR-0001](./docs/adr/0001-relate-wasm-ephemeral-clones-for-what-if.md)) that free cleanly afterward.
- **Persistence & export:** Uploaded Contract Bundles and `384d` neural vectors persist across browser reloads in IndexedDB ([`src/web/bundleStore.ts`](./src/web/bundleStore.ts) and [`src/web/neuralVectorStore.ts`](./src/web/neuralVectorStore.ts)), and one click (or `npm run cli -- export`) generates a standalone `seed.cypher` script ([`src/core/seeder.ts`](./src/core/seeder.ts)) to populate a persistent `.rl` database for `relate serve` MCP workflows.

---

## Architecture

```mermaid
flowchart LR
  Input["Contracts (.md / .txt / .pdf / .docx / .zip)"] --> Parser["Deterministic Parser (src/core/parser.ts)"]
  Parser --> Embedder["64d Deterministic or 384d MiniLM ONNX"]
  Embedder --> Relate["In-Memory RelateDb WASM (@relate/relate-wasm)"]
  Relate --> Traps["5-Trap Cypher & Vector Suite"]
  Relate --> Search["Hybrid Context Search"]
  Relate --> Sim["Ephemeral RelateDb Clones (What-If Simulation)"]
  Traps --> Advisory["Optional Grounded Trap Advisory (Ollama / OpenAI / Claude)"]
```

> [!NOTE]
> Trap detection, severity, and What-If deltas are always computed by deterministic Relate Cypher + vector queries. Optional AI features only assist with local embeddings or draft human-readable redline briefs for an already-proven Trap.

| Path | Role |
| :--- | :--- |
| [`src/core/`](./src/core/) | Isomorphic parser, `.pdf`/`.docx`/`.zip` extractors, `64d`/`384d` embedders, Relate WASM engine & seeder, 5-trap suite, What-If simulator, hybrid search, optional advisory client, and demo bundles. Node-only WASM boot is isolated in [`relateNode.ts`](./src/core/relateNode.ts). |
| [`src/cli/`](./src/cli/) | Node.js CLI wrapper (`analyze`, `query`, `export`) over `src/core/`. |
| [`src/web/`](./src/web/) | React 19 + Vite + React Flow workbench with live Cypher console, IndexedDB storage, and responsive desktop/mobile panes. |
| [`docs/adr/`](./docs/adr/) | Architectural Decision Records covering [ephemeral clones](./docs/adr/0001-relate-wasm-ephemeral-clones-for-what-if.md), [deterministic graph extraction](./docs/adr/0002-deterministic-structural-graph-over-llm-extraction.md), and [optional grounded AI](./docs/adr/0003-optional-grounded-ai-layer.md). |

---

## Quick Start

### Online

Open [**https://clausegraph.bayue.my.id**](https://clausegraph.bayue.my.id) in any modern browser. All contract parsing, Relate graph seeding, Cypher queries, and What-If simulations execute locally in WebAssembly.

### Local Workbench

**Prerequisites:** Node.js 20+ (verified on Node 24; no Python or external database required).

```bash
git clone https://github.com/mbayue/clausegraph.git
cd clausegraph
npm install
npm run dev
```

Open the local URL printed by Vite (default `http://localhost:5173`).

---

## CLI & `relate serve` MCP

Analyze the built-in bundles or your own local contract folder offline:

```bash
# Analyze the built-in 4-document Acme Cloud Enterprise Deal
npm run cli -- analyze --demo acme

# Analyze a local folder of .md, .txt, .pdf, or .docx contracts
npm run cli -- analyze ./path/to/contracts

# Run arbitrary live Cypher against a Contract Bundle in Relate WASM
npm run cli -- query --demo acme "MATCH (d:Document) RETURN d.id AS doc, d.precedence AS tier ORDER BY d.precedence"

# Export portable bundle.json + seed.cypher (for browser upload or 'relate serve' MCP)
npm run cli -- export --demo acme --out ./exported-acme
```

See [docs/mcp-setup.md](./docs/mcp-setup.md) for loading exported `seed.cypher` scripts into `relate serve` so MCP clients can inspect the graph and draft redlines.

---

## Optional AI Layer (Off by Default)

Core trap detection, graph visualization, What-If simulation, Hybrid Context Search (`64d`), and Cypher queries require **no API key** and run 100% locally. Two optional AI capabilities are off by default:

- **384d Neural Embeddings:** Toggle `64d` / `384d neural` in the workbench top bar to run local MiniLM (`Xenova/all-MiniLM-L6-v2` via `@huggingface/transformers`, ~23 MB browser-cached). Your selected profile persists in `localStorage` and computed clause vectors cache in IndexedDB keyed by SHA-256 hash.
- **Grounded Trap Advisory (Local Ollama or BYOK):** Generates plain-English risk summaries, negotiation talking points, and suggested redline copy grounded strictly in a graph-proven Trap.

### Providers, Default Models & Where to Enter an API Key

1. Open a Contract Bundle and select any Trap in the **Trap inbox**.
2. In the right-hand **Clause inspector**, switch to the **AI advisory** tab and click **Configure AI provider** (or **Configure** / **Settings**).
3. Choose a provider, confirm or override the model/base URL, paste your API key (optional for localhost endpoints; required for external HTTPS endpoints), click **Save & enable**, and click **Generate AI advisory**.

| Provider Preset | Default Model | Default Endpoint | API Key |
| :--- | :--- | :--- | :---: |
| **Local Ollama (Private)** | `llama3.2` | `http://localhost:11434/v1` | Optional (`localhost`) / Required (`https://`) |
| **Anthropic Claude (BYOK)** | `claude-sonnet-4-5` | `https://api.anthropic.com/v1` | Required (`https://`) |
| **OpenAI (BYOK)** | `gpt-4o-mini` | `https://api.openai.com/v1` | Required (`https://`) |
| **Google Gemini (BYOK)** | `gemini-2.5-flash` | `https://generativelanguage.googleapis.com/v1beta/openai` | Required (`https://`) |
| **OpenRouter (BYOK)** | `openai/gpt-4o-mini` | `https://openrouter.ai/api/v1` | Required (`https://`) |
| **Custom endpoint** *(OpenAI-compatible)* | *(user-defined)* | `http://localhost:8080/v1` (or any `https://` URL) | Optional (`localhost`) / Required (`https://`) |

> [!IMPORTANT]
> API keys default to `sessionStorage` (cleared when the tab closes) and are persisted to `localStorage` only if you explicitly enable *"Remember API key in local storage on this device"*; keys are never written to IndexedDB or URLs. When requesting a Trap Advisory, only the specific Clauses, `DefinedTerm`s, and `Amendment`s cited by that Trap are sent—never unrelated Clauses in your Contract Bundle. See [ADR-0003](./docs/adr/0003-optional-grounded-ai-layer.md).

---

## Development

| Command | Description |
| :--- | :--- |
| `npm run check` | Verification gate: `tsc --noEmit`, Vitest suite (including live WASM integration & AST regression guards), and production `vite build`. |
| `npm test` | Run the Vitest test suite (`--fileParallelism=false`). |
| `npm run build` | Type-check and build the static workbench into `dist/`. |
| `npm run preview` | Preview the production Vite build locally. |
| `npm run generate:samples` | Regenerate `.docx` / `.zip` sample packs in `public/samples/`. |

**Additional Documentation:** [GLOSSARY.md](./GLOSSARY.md) • [docs/gotchas.md](./docs/gotchas.md) • [docs/mcp-setup.md](./docs/mcp-setup.md) • [docs/adr/](./docs/adr/)
