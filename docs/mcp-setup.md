# Using ClauseGraph with `relate serve` (MCP for AI Agents)

ClauseGraph runs 100% locally in both the browser and Node.js via `@relate/relate-wasm`, and can also export any Contract Bundle as a portable `.cypher` seed script for **`relate serve`** so your AI coding or writing agent (Claude Code, Cursor, Antigravity, etc.) can query the contract graph directly via MCP and draft surgical redlines.

## 1. Export Your Contract Bundle

```bash
npm run cli -- export --demo acme --out ./exported-acme
# Or export your own local folder of .md / .txt / .pdf contracts:
# npm run cli -- export ./my-contracts --out ./exported-deal
```

This creates:
- `exported-acme/bundle.json` — Portable JSON bundle (can be loaded into the ClauseGraph Web Workbench).
- `exported-acme/seed.cypher` — Standalone Cypher seed script with all `Document`, `Clause`, `DefinedTerm`, `MissingSection`, and `Deadline` nodes, structural edges, and 64-dim embeddings.

## 2. Load into a Local Relate `.rl` Database

If you have the native `relate` CLI installed (from [github.com/relatedb/relate/releases](https://github.com/relatedb/relate/releases)):

```bash
relate init acme-deal.rl
relate query acme-deal.rl --file ./exported-acme/seed.cypher
relate serve acme-deal.rl
```

## 3. Connect Your MCP Client & Draft Surgical Redlines

Point your MCP client at the running `relate serve` instance and prompt:

> *"Query the ClauseGraph database for any multi-hop Shadow Definition Overrides (`AMENDS -> DefinedTerm <- USES_TERM <- Clause -> CITES`) and draft a surgical redline memo citing the exact Document IDs and Section IDs to neutralize the risk without creating any Dangling Citations."*
