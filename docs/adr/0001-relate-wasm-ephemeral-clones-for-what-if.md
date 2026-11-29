# Use Relate WASM with JSON/Cypher Bundles and Ephemeral Clones for What-If Simulation

---
status: accepted
---

We run `@relate/relate-wasm` natively in both Node.js (CLI) and the browser (zero-install playground), transporting Contract Bundles as portable JSON/Cypher seeds rather than raw `.rl` binary files. For What-If Simulation, we instantiate an ephemeral in-memory `new RelateDb()` clone and replay the mutated seed (~<5ms) rather than using `BEGIN`/`ROLLBACK` transactions.

## Context & Spike Evidence

Our Windows spike (`@relate/relate-wasm@1.4.0`) verified that WASM `RelateDb` supports in-memory and browser OPFS execution, multi-hop Cypher, and `db.index.vector.queryNodes`, but cannot directly mount arbitrary `.rl` binary files and does not support `BEGIN`/`ROLLBACK` Cypher transaction syntax. Using portable JSON/Cypher seeds with ephemeral clones eliminates Windows file-locking issues, enables instant zero-install browser demos for judges, and still allows CLI export of `.cypher` seeds for `relate serve` MCP workflows.
