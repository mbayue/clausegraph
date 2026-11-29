# Optional Grounded AI Layer (Local Neural Embeddings & Grounded Trap Advisory)

---
status: accepted
---

ClauseGraph remains 100% functional offline and zero-config with deterministic structural parsing, Cypher Trap proofs, and deterministic 64-dim embeddings by default. Any AI capability is strictly opt-in, lazy-loaded, and separated into two layers: (1) an optional local neural **Embedding Profile** (`Xenova/all-MiniLM-L6-v2` ONNX via `@huggingface/transformers`, 384-dim) that dynamically rebuilds Relate's `clause_vec` vector index, and (2) an optional grounded **Trap Advisory** powered by either Local Ollama (`localhost:11434`) or an explicit opt-in BYOK provider (OpenAI-compatible, or Anthropic Claude via the browser-direct-access header; key kept in `sessionStorage` by default, sending only the Trap's involved Clauses after an explicit privacy notice).

## Rationale

This preserves the auditability, determinism, and privacy guarantees of ADR-0002 ("why not paste this into ChatGPT?"): AI can never create, suppress, or modify a Trap, and external calls are strictly scoped to graph-proven Clauses rather than whole-document uploads. At the same time, opt-in local neural embeddings deepen Relate's hybrid vector-graph capabilities, and grounded Trap Advisories translate deterministic graph evidence into actionable negotiation briefs and redlines. The chosen Embedding Profile is remembered in `localStorage`, and computed 384-dim clause vectors are cached in IndexedDB (`src/web/neuralVectorStore.ts`, keyed by a SHA-256 hash of the clause title and body) so reloads do not re-embed; only numeric vectors are cached, never API keys. We deliberately skip multi-GB in-browser WebLLM weights (unreliable on non-WebGPU machines) and LLM-based document/trap extraction.
