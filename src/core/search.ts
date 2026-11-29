import { assertFiniteVector, embedText } from "./embedder.ts";
import type { RelateEngine } from "./relateEngine.ts";

export interface HybridSearchHit {
  clauseId: string;
  docId: string;
  title: string;
  score: number;
  neighbors: Array<{
    nodeId: string;
    label: string;
    relType: string;
    direction: "OUT" | "IN";
  }>;
}

export interface HybridSearchResult {
  query: string;
  hits: HybridSearchHit[];
  highlightedNodeIds: string[];
  highlightedEdges: Array<{ source: string; target: string; label: string }>;
  cypherQuery: string;
  elapsedMs: number;
}

/**
 * Runs a Hybrid Context Search inside Relate WASM:
 * 1. Embeds the natural-language query locally (64-dim legal-semantic vector).
 * 2. Calls `db.index.vector.queryNodes('clause_vec', k, vec)` for semantic recall.
 * 3. Expands 1-hop structural neighbors (AMENDS, CITES, CITES_MISSING, USES_TERM, DEFINES)
 *    around each semantic hit so connected obligations and terms light up together.
 */
export function runHybridContextSearch(
  engine: RelateEngine,
  query: string,
  options?: { limit?: number; minScore?: number; queryVector?: number[] }
): HybridSearchResult {
  const trimmed = query.trim();
  const rawLimit = options?.limit;
  const limit = Math.max(
    1,
    Math.min(100, Math.floor(typeof rawLimit === "number" && Number.isFinite(rawLimit) ? rawLimit : 5))
  );
  const rawMinScore = options?.minScore;
  const minScore = Math.max(
    0,
    Math.min(1, typeof rawMinScore === "number" && Number.isFinite(rawMinScore) ? rawMinScore : 0.25)
  );

  if (!trimmed) {
    return {
      query: "",
      hits: [],
      highlightedNodeIds: [],
      highlightedEdges: [],
      cypherQuery: "",
      elapsedMs: 0,
    };
  }

  const t0 = performance.now();
  let vec: number[];
  if (options?.queryVector !== undefined) {
    assertFiniteVector(options.queryVector, null, "Search queryVector");
    vec = options.queryVector;
  } else {
    vec = embedText(trimmed);
  }
  const vecCypher = `CALL db.index.vector.queryNodes('clause_vec', ${limit}, [${vec.join(", ")}]) YIELD node, score
WHERE score >= ${minScore}
RETURN node.id AS clauseId, node.doc_id AS docId, node.title AS title, score`;

  const vectorRows = engine.queryRows<{
    clauseId: string;
    docId: string;
    title: string;
    score: number;
  }>(vecCypher);

  const highlightedNodes = new Set<string>();
  const highlightedEdges: Array<{ source: string; target: string; label: string }> = [];
  const edgeKeys = new Set<string>();
  const hits: HybridSearchHit[] = [];

  for (const row of vectorRows) {
    highlightedNodes.add(row.clauseId);

    const outRows = engine.queryRows<{
      targetId: string;
      targetName: string | null;
      relType: string;
    }>(
      `MATCH (c:Clause {id: $id})-[r:AMENDS|CITES|CITES_MISSING|USES_TERM|DEFINES]->(n)
       RETURN n.id AS targetId, COALESCE(n.title, n.name, n.section_id) AS targetName, type(r) AS relType`,
      { id: row.clauseId }
    );

    const inRows = engine.queryRows<{
      sourceId: string;
      sourceName: string | null;
      relType: string;
    }>(
      `MATCH (n)-[r:AMENDS|CITES]->(c:Clause {id: $id})
       RETURN n.id AS sourceId, COALESCE(n.title, n.name) AS sourceName, type(r) AS relType`,
      { id: row.clauseId }
    );

    const neighbors: HybridSearchHit["neighbors"] = [];

    for (const o of outRows) {
      if (!o.targetId) continue;
      highlightedNodes.add(o.targetId);
      const ek = `${row.clauseId}->${o.targetId}:${o.relType}`;
      if (!edgeKeys.has(ek)) {
        edgeKeys.add(ek);
        highlightedEdges.push({ source: row.clauseId, target: o.targetId, label: o.relType });
      }
      neighbors.push({
        nodeId: o.targetId,
        label: o.targetName ?? o.targetId,
        relType: o.relType,
        direction: "OUT",
      });
    }

    for (const i of inRows) {
      if (!i.sourceId) continue;
      highlightedNodes.add(i.sourceId);
      const ek = `${i.sourceId}->${row.clauseId}:${i.relType}`;
      if (!edgeKeys.has(ek)) {
        edgeKeys.add(ek);
        highlightedEdges.push({ source: i.sourceId, target: row.clauseId, label: i.relType });
      }
      neighbors.push({
        nodeId: i.sourceId,
        label: i.sourceName ?? i.sourceId,
        relType: i.relType,
        direction: "IN",
      });
    }

    hits.push({
      clauseId: row.clauseId,
      docId: row.docId,
      title: row.title,
      score: row.score,
      neighbors,
    });
  }

  const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;

  return {
    query: trimmed,
    hits,
    highlightedNodeIds: Array.from(highlightedNodes),
    highlightedEdges,
    cypherQuery: vecCypher,
    elapsedMs,
  };
}
