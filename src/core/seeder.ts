import {
  EMBEDDING_DIM,
  assertFiniteVector,
  embedText,
  getBundleEmbeddingDim,
} from "./embedder.ts";
import { RelateEngine } from "./relateEngine.ts";
import type { ContractBundle } from "./types.ts";

function cypherStr(val: string | null | undefined): string {
  if (val == null) return "null";
  const escaped = val
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\r?\n/g, "\\n");
  return `'${escaped}'`;
}

function cypherNum(val: number | null | undefined): string {
  if (val == null || Number.isNaN(val)) return "null";
  return String(val);
}

function cypherVec(
  vec: number[] | undefined,
  fallbackText: string,
  expectedDim: number,
  clauseId: string
): string {
  if (vec && vec.length > 0) {
    assertFiniteVector(vec, expectedDim, `Clause ${clauseId}`);
    return `[${vec.join(", ")}]`;
  }
  if (expectedDim !== EMBEDDING_DIM) {
    throw new Error(
      `Missing ${expectedDim}-dim embedding for clause ${clauseId}; re-embed the bundle before seeding.`
    );
  }
  return `[${embedText(fallbackText).join(", ")}]`;
}

export function bundleToCypherScript(bundle: ContractBundle): string {
  const embeddingDim = getBundleEmbeddingDim(bundle);
  const lines: string[] = [];
  lines.push(`// ClauseGraph Seed Script — ${bundle.name}`);

  for (const doc of bundle.documents) {
    lines.push(
      `CREATE (:Document {id: ${cypherStr(doc.id)}, title: ${cypherStr(doc.title)}, doc_type: ${cypherStr(doc.docType)}, precedence: ${doc.precedence}});`
    );
  }

  for (const party of bundle.parties) {
    lines.push(
      `CREATE (:Party {id: ${cypherStr(party.id)}, name: ${cypherStr(party.name)}, role: ${cypherStr(party.role)}});`
    );
  }

  for (const term of bundle.definedTerms) {
    lines.push(
      `CREATE (:DefinedTerm {id: ${cypherStr(term.id)}, name: ${cypherStr(term.name)}, definition: ${cypherStr(term.definition)}, defined_in_doc_id: ${cypherStr(term.definedInDocId ?? null)}});`
    );
  }

  for (const missing of bundle.missingSections) {
    lines.push(
      `CREATE (:MissingSection {id: ${cypherStr(missing.id)}, section_id: ${cypherStr(missing.sectionId)}, doc_hint: ${cypherStr(missing.docHint ?? null)}});`
    );
  }

  for (const clause of bundle.clauses) {
    const vecStr = cypherVec(
      clause.embedding,
      `${clause.title} ${clause.body}`,
      embeddingDim,
      clause.id
    );
    lines.push(
      `CREATE (:Clause {id: ${cypherStr(clause.id)}, doc_id: ${cypherStr(clause.docId)}, section_id: ${cypherStr(clause.sectionId)}, title: ${cypherStr(clause.title)}, body: ${cypherStr(clause.body)}, cap_amount: ${cypherNum(clause.capAmount)}, notice_days: ${cypherNum(clause.noticeDays)}, governing_law: ${cypherStr(clause.governingLaw)}, topic: ${cypherStr(clause.topic ?? "GENERAL")}, embedding: ${vecStr}});`
    );
  }

  for (const dl of bundle.deadlines) {
    lines.push(
      `CREATE (:Deadline {id: ${cypherStr(dl.id)}, label: ${cypherStr(dl.label)}, days: ${dl.days}, trigger_clause_id: ${cypherStr(dl.triggerClauseId)}});`
    );
  }

  // CONTAINS edges
  for (const clause of bundle.clauses) {
    lines.push(
      `MATCH (d:Document {id: ${cypherStr(clause.docId)}}), (c:Clause {id: ${cypherStr(clause.id)}}) CREATE (d)-[:CONTAINS]->(c);`
    );
  }

  // DEFINES edges
  for (const term of bundle.definedTerms) {
    if (term.definedInClauseId) {
      lines.push(
        `MATCH (c:Clause {id: ${cypherStr(term.definedInClauseId)}}), (t:DefinedTerm {id: ${cypherStr(term.id)}}) CREATE (c)-[:DEFINES]->(t);`
      );
    }
  }

  // USES_TERM edges
  for (const usage of bundle.termUsages) {
    lines.push(
      `MATCH (c:Clause {id: ${cypherStr(usage.clauseId)}}), (t:DefinedTerm {id: ${cypherStr(usage.termId)}}) CREATE (c)-[:USES_TERM]->(t);`
    );
  }

  // CITES / CITES_MISSING edges
  for (const cite of bundle.citations) {
    if (cite.toClauseId) {
      lines.push(
        `MATCH (a:Clause {id: ${cypherStr(cite.fromClauseId)}}), (b:Clause {id: ${cypherStr(cite.toClauseId)}}) CREATE (a)-[:CITES {raw_ref: ${cypherStr(cite.rawRef)}}]->(b);`
      );
    } else if (cite.missingSectionId) {
      lines.push(
        `MATCH (a:Clause {id: ${cypherStr(cite.fromClauseId)}}), (m:MissingSection {id: ${cypherStr(cite.missingSectionId)}}) CREATE (a)-[:CITES_MISSING {raw_ref: ${cypherStr(cite.rawRef)}}]->(m);`
      );
    }
  }

  // AMENDS edges
  for (const amend of bundle.amendments) {
    const targetLabel = amend.targetType === "DefinedTerm" ? "DefinedTerm" : "Clause";
    lines.push(
      `MATCH (a:Clause {id: ${cypherStr(amend.fromClauseId)}}), (t:${targetLabel} {id: ${cypherStr(amend.targetId)}}) CREATE (a)-[:AMENDS {kind: ${cypherStr(amend.kind)}, summary: ${cypherStr(amend.summary)}}]->(t);`
    );
  }

  // SETS_DEADLINE edges
  for (const dl of bundle.deadlines) {
    lines.push(
      `MATCH (c:Clause {id: ${cypherStr(dl.triggerClauseId)}}), (dl:Deadline {id: ${cypherStr(dl.id)}}) CREATE (c)-[:SETS_DEADLINE]->(dl);`
    );
  }

  // Vector index for Relate hybrid semantic search (works in both WASM and `relate serve`)
  lines.push(
    `CREATE VECTOR INDEX clause_vec FOR (c:Clause) ON (c.embedding) OPTIONS {indexConfig: {\`vector.dimensions\`: ${embeddingDim}, \`vector.similarity_function\`: 'cosine'}};`
  );

  return lines.join("\n");
}

export function seedRelateEngine(bundle: ContractBundle): RelateEngine {
  const engine = new RelateEngine();
  const script = bundleToCypherScript(bundle);
  const results = engine.executeScript(script);
  const firstErr = results.find((r) => r.error);
  if (firstErr?.error) {
    throw new Error(`Failed seeding RelateDb: ${firstErr.error}`);
  }

  return engine;
}
