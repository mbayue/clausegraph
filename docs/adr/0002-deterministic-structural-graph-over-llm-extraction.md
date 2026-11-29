# Deterministic Structural Graph & Hybrid Cypher-Vector Detection Over LLM Extraction

---
status: accepted
---

ClauseGraph parses Contract Bundles deterministically into structural nodes (`Document`, `Clause`, `DefinedTerm`, `Party`, `Deadline`, `MissingSection`) and edges (`CONTAINS`, `DEFINES`, `USES_TERM`, `CITES`, `CITES_MISSING`, `AMENDS`), then detects Traps using explicit Cypher queries and Relate vector search (`db.index.vector.queryNodes`) with a deterministic 64-dimensional local legal-semantic embedder (`src/core/embedder.ts`). We deliberately do not rely on an LLM to extract `CONFLICTS_WITH` edges.

## Rationale

LLM-only extraction fails both privacy (sending confidential contracts to external APIs) and auditability ("why not paste this into ChatGPT?"). Deterministic structural parsing plus Relate Cypher and local vector search makes every Trap reproducible, inspectable via live Cypher, fast enough for interactive <5ms What-If Simulation, and 100% private/offline-capable.
