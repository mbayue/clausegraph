export type DocType =
  | "MSA"
  | "SOW"
  | "DPA"
  | "ADDENDUM"
  | "OFFER"
  | "PIIA"
  | "EQUITY"
  | "OTHER";

export interface DocumentNode {
  id: string;
  title: string;
  docType: DocType;
  precedence: number;
  filename?: string;
}

export interface ClauseNode {
  id: string;
  docId: string;
  sectionId: string;
  title: string;
  body: string;
  capAmount?: number | null;
  noticeDays?: number | null;
  governingLaw?: string | null;
  topic?: string | null;
  embedding?: number[];
}

export interface DefinedTermNode {
  id: string;
  name: string;
  definition: string;
  definedInDocId?: string | null;
  definedInClauseId?: string | null;
}

export interface PartyNode {
  id: string;
  name: string;
  role: string;
}

export interface DeadlineNode {
  id: string;
  label: string;
  days: number;
  triggerClauseId: string;
}

export interface MissingSectionNode {
  id: string;
  sectionId: string;
  docHint?: string | null;
}

export interface CitationEdge {
  fromClauseId: string;
  toClauseId?: string;
  missingSectionId?: string;
  rawRef: string;
}

export interface AmendmentEdge {
  fromClauseId: string;
  targetType: "Clause" | "DefinedTerm";
  targetId: string;
  kind: "REPLACES" | "MODIFIES" | "DELETES" | "SUPERSEDES";
  summary: string;
}

export interface TermUsageEdge {
  clauseId: string;
  termId: string;
}

export type EmbeddingProfileId = "deterministic-64" | "neural-minilm-384";

export interface EmbeddingProfileConfig {
  id: EmbeddingProfileId;
  label: string;
  dimensions: number;
  semanticTrapThreshold: number;
  searchMinScore: number;
}

export interface ContractBundle {
  id: string;
  name: string;
  description: string;
  embeddingProfile?: EmbeddingProfileId;
  documents: DocumentNode[];
  clauses: ClauseNode[];
  definedTerms: DefinedTermNode[];
  parties: PartyNode[];
  deadlines: DeadlineNode[];
  missingSections: MissingSectionNode[];
  citations: CitationEdge[];
  amendments: AmendmentEdge[];
  termUsages: TermUsageEdge[];
}

export type TrapSeverity = "CRITICAL" | "HIGH" | "MEDIUM";

export type TrapCategory =
  | "SHADOW_DEFINITION_OVERRIDE"
  | "PRECEDENCE_CLASH"
  | "DANGLING_CITATION"
  | "SILENT_SEMANTIC_CONTRADICTION"
  | "UNDEFINED_TERM_RISK";

export interface Trap {
  id: string;
  category: TrapCategory;
  severity: TrapSeverity;
  title: string;
  summary: string;
  explanation: string;
  cypherQuery: string;
  involvedClauseIds: string[];
  involvedNodeIds: string[];
  involvedEdges: Array<{ source: string; target: string; label: string }>;
  metrics?: Record<string, string | number>;
}

export type RedlineMutation =
  | { type: "strike_clause"; clauseId: string }
  | { type: "revert_term"; termId: string }
  | {
      type: "override_param";
      clauseId: string;
      capAmount?: number | null;
      noticeDays?: number | null;
      governingLaw?: string | null;
    };

export interface SimulationResult {
  baselineTraps: Trap[];
  simulatedTraps: Trap[];
  resolvedTraps: Trap[];
  newTraps: Trap[];
  persistingTraps: Trap[];
  elapsedMs: number;
  mutations: RedlineMutation[];
  mutatedBundle: ContractBundle;
}
