import {
  EMBEDDING_DIM,
  assertFiniteVector,
  embedText,
  getBundleEmbeddingDim,
  getBundleEmbeddingProfile,
} from "./embedder.ts";
import type { RelateEngine } from "./relateEngine.ts";
import type { ContractBundle, Trap, TrapSeverity } from "./types.ts";

export const TRAP_QUERIES = {
  SHADOW_DEFINITION_OVERRIDE: `MATCH (dAmend:Document)-[:CONTAINS]->(a:Clause)-[am:AMENDS]->(t:DefinedTerm)<-[:USES_TERM]-(c:Clause)<-[:CONTAINS]-(dBase:Document)
WHERE dAmend.precedence >= dBase.precedence
OPTIONAL MATCH (c)-[:CITES]->(downstream:Clause)
RETURN a.id AS amendId, a.title AS amendTitle, dAmend.id AS amendDoc,
       t.id AS termId, t.name AS termName, am.summary AS amendSummary,
       c.id AS affectedId, c.title AS affectedTitle, dBase.id AS baseDoc,
       downstream.id AS downstreamId, downstream.title AS downstreamTitle`,

  PRECEDENCE_CLASH: `MATCH (d1:Document)-[:CONTAINS]->(c1:Clause),
      (d2:Document)-[:CONTAINS]->(c2:Clause)
WHERE d1.precedence < d2.precedence
  AND c1.topic = c2.topic
  AND c1.topic <> 'GENERAL'
  AND c1.topic <> 'DEFINITIONS'
  AND NOT (c2)-[:AMENDS]->(c1)
  AND (
    (c1.cap_amount IS NOT NULL AND c2.cap_amount IS NOT NULL AND c1.cap_amount <> c2.cap_amount)
    OR (c1.notice_days IS NOT NULL AND c2.notice_days IS NOT NULL AND c1.notice_days <> c2.notice_days)
    OR (c1.governing_law IS NOT NULL AND c2.governing_law IS NOT NULL AND c1.governing_law <> c2.governing_law)
  )
RETURN d1.id AS lowDoc, d1.precedence AS lowPrec, c1.id AS lowId, c1.title AS lowTitle,
       c1.cap_amount AS lowCap, c1.notice_days AS lowNotice, c1.governing_law AS lowLaw,
       d2.id AS highDoc, d2.precedence AS highPrec, c2.id AS highId, c2.title AS highTitle,
       c2.cap_amount AS highCap, c2.notice_days AS highNotice, c2.governing_law AS highLaw,
       c1.topic AS topic`,

  DANGLING_CITATION: `MATCH (d:Document)-[:CONTAINS]->(c:Clause)-[r:CITES_MISSING]->(m:MissingSection)
RETURN d.id AS docId, c.id AS clauseId, c.title AS clauseTitle,
       m.id AS missingId, m.section_id AS sectionId, m.doc_hint AS docHint, r.raw_ref AS rawRef`,

  UNDEFINED_TERM_RISK: `MATCH (d:Document)-[:CONTAINS]->(c:Clause)-[:USES_TERM]->(t:DefinedTerm)
WHERE NOT (:Clause)-[:DEFINES]->(t)
RETURN d.id AS docId, c.id AS clauseId, c.title AS clauseTitle,
       t.id AS termId, t.name AS termName`,
} as const;

const SEVERITY_RANK: Record<TrapSeverity, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
};

function formatDollars(amount: number): string {
  if (amount === 0) return "$0 (Uncapped)";
  return `$${amount.toLocaleString("en-US")}`;
}

export function detectTraps(
  engine: RelateEngine,
  bundle: ContractBundle,
  options?: { semanticThreshold?: number }
): Trap[] {
  const semanticThreshold =
    options?.semanticThreshold ?? getBundleEmbeddingProfile(bundle).semanticTrapThreshold;
  const expectedDim = getBundleEmbeddingDim(bundle);
  const traps: Trap[] = [];
  const clashPairKeys = new Set<string>();

  // 1. Shadow Definition Override (Multi-Hop)
  const shadowRows = engine.queryRows<{
    amendId: string;
    amendTitle: string;
    amendDoc: string;
    termId: string;
    termName: string;
    amendSummary: string;
    affectedId: string;
    affectedTitle: string;
    baseDoc: string;
    downstreamId: string | null;
    downstreamTitle: string | null;
  }>(TRAP_QUERIES.SHADOW_DEFINITION_OVERRIDE);

  const seenShadow = new Set<string>();
  for (const r of shadowRows) {
    const key = `${r.amendId}->${r.termId}->${r.affectedId}->${r.downstreamId ?? ""}`;
    if (seenShadow.has(key)) continue;
    seenShadow.add(key);

    const involvedClauseIds = [r.amendId, r.affectedId];
    const involvedNodeIds = [r.amendId, r.termId, r.affectedId];
    const involvedEdges: Array<{ source: string; target: string; label: string }> = [
      { source: r.amendId, target: r.termId, label: "AMENDS" },
      { source: r.affectedId, target: r.termId, label: "USES_TERM" },
    ];
    if (r.downstreamId) {
      involvedClauseIds.push(r.downstreamId);
      involvedNodeIds.push(r.downstreamId);
      involvedEdges.push({ source: r.affectedId, target: r.downstreamId, label: "CITES" });
    }

    const chainText = r.downstreamId
      ? `${r.amendId} amends "${r.termName}", silently altering ${r.affectedId} (${r.affectedTitle}) which cites ${r.downstreamId} (${r.downstreamTitle}).`
      : `${r.amendId} amends "${r.termName}", silently altering ${r.affectedId} (${r.affectedTitle}) in ${r.baseDoc}.`;

    traps.push({
      id: `SHADOW-${r.amendId}-${r.termId}-${r.affectedId}${r.downstreamId ? `-${r.downstreamId}` : ""}`,
      category: "SHADOW_DEFINITION_OVERRIDE",
      severity: "CRITICAL",
      title: `Shadow Override of "${r.termName}"`,
      summary: chainText,
      explanation: `${r.amendDoc} (${r.amendId}) modifies the binding definition of "${r.termName}" (${r.amendSummary || "redefined"}), cascading through ${r.affectedId} without explicitly amending ${r.baseDoc}.`,
      cypherQuery: TRAP_QUERIES.SHADOW_DEFINITION_OVERRIDE,
      involvedClauseIds,
      involvedNodeIds,
      involvedEdges,
      metrics: {
        hops: r.downstreamId ? 3 : 2,
        term: r.termName,
      },
    });
  }

  // 2. Precedence Clash
  const clashRows = engine.queryRows<{
    lowDoc: string;
    lowPrec: number;
    lowId: string;
    lowTitle: string;
    lowCap: number | null;
    lowNotice: number | null;
    lowLaw: string | null;
    highDoc: string;
    highPrec: number;
    highId: string;
    highTitle: string;
    highCap: number | null;
    highNotice: number | null;
    highLaw: string | null;
    topic: string;
  }>(TRAP_QUERIES.PRECEDENCE_CLASH);

  for (const r of clashRows) {
    const pairKey = [r.lowId, r.highId].sort().join("::");
    clashPairKeys.add(pairKey);

    const diffs: string[] = [];
    const metrics: Record<string, string | number> = {
      topic: r.topic,
      tierDelta: `${r.lowDoc}(T${r.lowPrec}) vs ${r.highDoc}(T${r.highPrec})`,
    };

    if (r.lowCap != null && r.highCap != null && r.lowCap !== r.highCap) {
      diffs.push(`Liability cap ${formatDollars(r.lowCap)} vs ${formatDollars(r.highCap)}`);
      metrics.capClash = `${formatDollars(r.lowCap)} -> ${formatDollars(r.highCap)}`;
    }
    if (r.lowNotice != null && r.highNotice != null && r.lowNotice !== r.highNotice) {
      diffs.push(`Notice period ${r.lowNotice}d vs ${r.highNotice}d`);
      metrics.noticeClash = `${r.lowNotice}d -> ${r.highNotice}d`;
    }
    if (r.lowLaw != null && r.highLaw != null && r.lowLaw !== r.highLaw) {
      diffs.push(`Governing law ${r.lowLaw} vs ${r.highLaw}`);
      metrics.lawClash = `${r.lowLaw} -> ${r.highLaw}`;
    }

    traps.push({
      id: `CLASH-${r.lowId}-${r.highId}`,
      category: "PRECEDENCE_CLASH",
      severity: r.highCap === 0 ? "CRITICAL" : "HIGH",
      title: `Precedence Clash: ${r.lowId} vs ${r.highId}`,
      summary: `${diffs.join("; ")} across precedence tiers without an explicit AMENDS link.`,
      explanation: `${r.highDoc} (tier ${r.highPrec}) overrides ${r.lowDoc} (tier ${r.lowPrec}) on ${r.topic.replace(/_/g, " ").toLowerCase()}, creating an unlinked conflict: ${diffs.join(", ")}.`,
      cypherQuery: TRAP_QUERIES.PRECEDENCE_CLASH,
      involvedClauseIds: [r.lowId, r.highId],
      involvedNodeIds: [r.lowId, r.highId],
      involvedEdges: [{ source: r.highId, target: r.lowId, label: "PRECEDENCE_CLASH" }],
      metrics,
    });
  }

  // 3. Dangling Citation
  const danglingRows = engine.queryRows<{
    docId: string;
    clauseId: string;
    clauseTitle: string;
    missingId: string;
    sectionId: string;
    docHint: string | null;
    rawRef: string;
  }>(TRAP_QUERIES.DANGLING_CITATION);

  for (const r of danglingRows) {
    traps.push({
      id: `DANGLING-${r.clauseId}-${r.missingId}`,
      category: "DANGLING_CITATION",
      severity: "HIGH",
      title: `Dangling Citation: ${r.rawRef}`,
      summary: `${r.clauseId} (${r.clauseTitle}) cites "${r.rawRef}", which does not exist in the bundle.`,
      explanation: `Clause ${r.clauseId} in ${r.docId} relies on Section ${r.sectionId}${r.docHint ? ` of ${r.docHint}` : ""}, but that section is missing or was struck.`,
      cypherQuery: TRAP_QUERIES.DANGLING_CITATION,
      involvedClauseIds: [r.clauseId],
      involvedNodeIds: [r.clauseId, r.missingId],
      involvedEdges: [{ source: r.clauseId, target: r.missingId, label: "CITES_MISSING" }],
      metrics: {
        rawRef: r.rawRef,
        missingSection: r.sectionId,
      },
    });
  }

  // 4. Silent Semantic Contradiction (Hybrid Relate Vector Search + Graph Check)
  const seenSemanticPairs = new Set<string>();
  const clauseById = new Map(bundle.clauses.map((c) => [c.id, c]));

  for (const clause of bundle.clauses) {
    if (clause.topic === "DEFINITIONS") continue;
    let vec: number[];
    if (clause.embedding && clause.embedding.length > 0) {
      assertFiniteVector(clause.embedding, expectedDim, `Clause ${clause.id}`);
      vec = clause.embedding;
    } else if (expectedDim === EMBEDDING_DIM) {
      vec = embedText(`${clause.title} ${clause.body}`);
    } else {
      throw new Error(
        `Missing ${expectedDim}-dim embedding for clause ${clause.id}; cannot query clause_vec.`
      );
    }
    const vecQuery = `CALL db.index.vector.queryNodes('clause_vec', 4, [${vec.join(", ")}]) YIELD node, score
WHERE node.doc_id <> '${clause.docId.replace(/'/g, "\\'")}' AND score >= ${semanticThreshold}
RETURN node.id AS matchId, node.doc_id AS matchDocId, node.title AS matchTitle, score`;

    const matches = engine.queryRows<{
      matchId: string;
      matchDocId: string;
      matchTitle: string;
      score: number;
    }>(vecQuery);

    for (const m of matches) {
      const pairKey = [clause.id, m.matchId].sort().join("::");
      if (seenSemanticPairs.has(pairKey) || clashPairKeys.has(pairKey)) continue;

      const other = clauseById.get(m.matchId);
      if (!other || other.topic === "DEFINITIONS") continue;
      if (
        clause.topic &&
        other.topic &&
        clause.topic !== other.topic &&
        clause.topic !== "GENERAL" &&
        other.topic !== "GENERAL"
      ) {
        continue;
      }

      // Verify no direct AMENDS or CITES edge between the pair via Cypher
      const linked = engine.queryRows<{ cnt: number }>(
        `MATCH (a:Clause {id: '${clause.id.replace(/'/g, "\\'")}'})-[r:AMENDS|CITES]-(b:Clause {id: '${m.matchId.replace(/'/g, "\\'")}'})
         RETURN count(r) AS cnt`
      );
      if ((linked[0]?.cnt ?? 0) > 0) continue;

      // Check for genuine textual/obligation divergence (different law, cap, notice, or opposing dispute/IP keywords)
      const hasDivergence =
        (clause.governingLaw && other.governingLaw && clause.governingLaw !== other.governingLaw) ||
        (clause.capAmount != null && other.capAmount != null && clause.capAmount !== other.capAmount) ||
        (clause.noticeDays != null && other.noticeDays != null && clause.noticeDays !== other.noticeDays) ||
        hasPolarityDivergence(clause.body, other.body);

      if (!hasDivergence) continue;

      seenSemanticPairs.add(pairKey);
      const pct = Math.round(m.score * 100);
      const runnableVecCypher = `CALL db.index.vector.queryNodes('clause_vec', 4, [${vec.join(", ")}]) YIELD node, score
WHERE node.doc_id <> '${clause.docId.replace(/'/g, "\\'")}' AND score >= ${semanticThreshold}
RETURN node.id AS matchId, node.doc_id AS doc, node.title AS matchTitle, score`;

      traps.push({
        id: `SEMANTIC-${[clause.id, m.matchId].sort().join("-")}`,
        category: "SILENT_SEMANTIC_CONTRADICTION",
        severity: "MEDIUM",
        title: `Silent Semantic Contradiction (${pct}% match)`,
        summary: `${clause.id} (${clause.title}) and ${m.matchId} (${m.matchTitle}) govern the same subject across ${clause.docId} & ${m.matchDocId} with divergent terms and no AMENDS link.`,
        explanation: `Relate vector search matched ${clause.id} and ${m.matchId} at ${pct}% cosine similarity across separate documents, yet no structural AMENDS or CITES edge reconciles their conflicting obligations.`,
        cypherQuery: runnableVecCypher,
        involvedClauseIds: [clause.id, m.matchId],
        involvedNodeIds: [clause.id, m.matchId],
        involvedEdges: [{ source: clause.id, target: m.matchId, label: `VECTOR_${pct}%` }],
        metrics: {
          similarity: `${pct}%`,
          documents: `${clause.docId} ↔ ${m.matchDocId}`,
        },
      });
    }
  }

  // 5. Undefined Term Risk
  const undefRows = engine.queryRows<{
    docId: string;
    clauseId: string;
    clauseTitle: string;
    termId: string;
    termName: string;
  }>(TRAP_QUERIES.UNDEFINED_TERM_RISK);

  for (const r of undefRows) {
    traps.push({
      id: `UNDEF-${r.clauseId}-${r.termId}`,
      category: "UNDEFINED_TERM_RISK",
      severity: "MEDIUM",
      title: `Undefined Term: "${r.termName}"`,
      summary: `${r.clauseId} (${r.clauseTitle}) relies on "${r.termName}", which has no DEFINES clause anywhere in the bundle.`,
      explanation: `Operative clause ${r.clauseId} in ${r.docId} references the capitalized term "${r.termName}", leaving its scope ambiguous and unenforceable.`,
      cypherQuery: TRAP_QUERIES.UNDEFINED_TERM_RISK,
      involvedClauseIds: [r.clauseId],
      involvedNodeIds: [r.clauseId, r.termId],
      involvedEdges: [{ source: r.clauseId, target: r.termId, label: "USES_TERM" }],
      metrics: {
        term: r.termName,
        document: r.docId,
      },
    });
  }

  return traps.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}

function hasPolarityDivergence(a: string, b: string): boolean {
  const pairs: Array<[RegExp, RegExp]> = [
    [/\barbitration\b/i, /\b(?:courts?|litigation|jury|waiv\w*\s+arbitration)\b/i],
    [/\bwaiv(?:e|es|ed)\b/i, /\b(?:retain|reserve|preserve)s?\b/i],
    [/\bexclud(?:e|es|ed|ing)\b/i, /\b(?:assign|transfer)(?:e|es|ed|ing|s)?\b/i],
    [/\bnon-exclusive\s+(?:license|right)\b/i, /\bexclusive\s+(?:license|right)\b/i],
    [/\bno\s+auto-?renewal\b/i, /\bautomatically\s+renew/i],
  ];
  for (const [p1, p2] of pairs) {
    if ((p1.test(a) && p2.test(b)) || (p2.test(a) && p1.test(b))) {
      return true;
    }
  }
  return false;
}
