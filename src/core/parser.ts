import { embedText } from "./embedder.ts";
import type {
  AmendmentEdge,
  CitationEdge,
  ClauseNode,
  ContractBundle,
  DeadlineNode,
  DefinedTermNode,
  DocType,
  DocumentNode,
  MissingSectionNode,
  PartyNode,
  TermUsageEdge,
} from "./types.ts";

export interface RawDocumentInput {
  id?: string;
  title?: string;
  filename: string;
  content: string;
  docType?: DocType;
  precedence?: number;
}

const KNOWN_STATES = [
  "State of Delaware",
  "State of California",
  "State of New York",
  "State of Texas",
  "State of Washington",
  "England and Wales",
  "Singapore",
];

function inferDocMeta(input: RawDocumentInput): {
  id: string;
  title: string;
  docType: DocType;
  precedence: number;
} {
  const lowerName = input.filename.toLowerCase();
  const headerSlice = input.content.slice(0, 600);

  const explicitId = headerSlice.match(/^Doc-ID:\s*([A-Za-z0-9_-]+)/im)?.[1];
  const explicitPrec = headerSlice.match(/^Precedence:\s*(\d+)/im)?.[1];
  const firstLine = headerSlice.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
  const isSectionOrMetaLine = (line: string): boolean =>
    /^(?:#{1,6}\s+|(?:Doc-ID|Precedence|Parties):|(?:Section|Clause|Article)\s+\d+|\d+(?:\.\d+)*\.?\s+)/i.test(
      line
    );
  const explicitTitle =
    headerSlice.match(/^#\s+(.+)$/m)?.[1]?.trim() ??
    (explicitId && firstLine && !isSectionOrMetaLine(firstLine)
      ? firstLine
      : undefined);

  let docType: DocType = input.docType ?? "OTHER";
  let defaultPrec = 1;
  let defaultId = input.filename.replace(/\.[^.]+$/, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-");

  if (docType === "OTHER") {
    if (/addendum|amendment/.test(lowerName) || /addendum|amendment/i.test(explicitTitle ?? "")) {
      docType = "ADDENDUM";
      defaultPrec = 3;
      defaultId = explicitId ?? "ADD1";
    } else if (/dpa|data[-_ ]processing/.test(lowerName)) {
      docType = "DPA";
      defaultPrec = 2;
      defaultId = explicitId ?? "DPA";
    } else if (/sow|statement[-_ ]of[-_ ]work/.test(lowerName)) {
      docType = "SOW";
      defaultPrec = 2;
      defaultId = explicitId ?? "SOW";
    } else if (/piia|invention|confidentiality/.test(lowerName)) {
      docType = "PIIA";
      defaultPrec = 2;
      defaultId = explicitId ?? "PIIA";
    } else if (/equity|option|grant/.test(lowerName)) {
      docType = "EQUITY";
      defaultPrec = 3;
      defaultId = explicitId ?? "EQUITY";
    } else if (/offer/.test(lowerName)) {
      docType = "OFFER";
      defaultPrec = 1;
      defaultId = explicitId ?? "OFFER";
    } else if (/msa|master[-_ ]services/.test(lowerName)) {
      docType = "MSA";
      defaultPrec = 1;
      defaultId = explicitId ?? "MSA";
    }
  } else {
    defaultPrec = docType === "ADDENDUM" || docType === "EQUITY" ? 3 : docType === "MSA" || docType === "OFFER" ? 1 : 2;
  }

  return {
    id: input.id ?? explicitId ?? defaultId,
    title: input.title ?? explicitTitle ?? input.filename.replace(/\.[^.]+$/, ""),
    docType,
    precedence: input.precedence ?? (explicitPrec ? Number(explicitPrec) : defaultPrec),
  };
}

function extractCapAmount(text: string): number | null {
  if (/\b(?:unlimited\s+liability|no\s+cap|cap\s+shall\s+be\s+removed|uncapped)\b/i.test(text)) {
    return 0;
  }
  const dollarMatch = text.match(
    /(?:cap|liability|aggregate|exceed|limit(?:ed)?\s+to|maximum)[^.\n]{0,80}\$([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+(?:\.[0-9]+)?)(?:\s*(million|k|thousand))?/i
  );
  if (!dollarMatch) return null;
  const base = Number(dollarMatch[1].replace(/,/g, ""));
  if (Number.isNaN(base)) return null;
  const unit = dollarMatch[2]?.toLowerCase();
  if (unit === "million") return Math.round(base * 1_000_000);
  if (unit === "k" || unit === "thousand") return Math.round(base * 1_000);
  return Math.round(base);
}

function extractNoticeDays(text: string): number | null {
  const daysMatch = text.match(
    /\b(\d{1,3})\s*(?:calendar\s+|business\s+)?days?(?:\s+(?:prior\s+)?(?:written\s+)?notice|\s+of\s+(?:becoming\s+aware|discovery|breach)|\s+to\s+cure)?\b/i
  );
  if (daysMatch) {
    return Number(daysMatch[1]);
  }
  const hoursMatch = text.match(/\b(\d{1,3})\s*hours?\b/i);
  if (hoursMatch) {
    return Math.max(1, Math.round(Number(hoursMatch[1]) / 24));
  }
  return null;
}

function extractGoverningLaw(text: string): string | null {
  for (const state of KNOWN_STATES) {
    if (new RegExp(`\\b${state}\\b`, "i").test(text)) {
      return state;
    }
  }
  return null;
}

function inferTopic(title: string, body: string): string {
  const combined = `${title} ${body}`.toLowerCase();
  if (/definition|defined\s+term/.test(title.toLowerCase()) || /^["“][A-Z]/.test(body.trim())) {
    return "DEFINITIONS";
  }
  if (/breach|security\s+incident|unauthorized\s+access/.test(combined)) return "BREACH_NOTICE";
  if (/liability|limitation\s+of\s+liability|cap/.test(combined)) return "LIABILITY";
  if (/indemnif/.test(combined)) return "INDEMNITY";
  if (/arbitration|dispute|litigation|venue|forum/.test(combined)) return "DISPUTE_RESOLUTION";
  if (/governing\s+law|jurisdiction/.test(combined)) return "GOVERNING_LAW";
  if (/intellectual\s+property|invention|prior\s+inventions|ip\s+assignment/.test(combined)) {
    return "IP_OWNERSHIP";
  }
  if (/termination|notice\s+period|resign|renewal/.test(combined)) return "TERMINATION_NOTICE";
  if (/confidential/.test(combined)) return "CONFIDENTIALITY";
  return "GENERAL";
}

function splitIntoClauses(doc: DocumentNode, content: string): ClauseNode[] {
  const lines = content.split(/\r?\n/);
  const headingRegex =
    /^(?:#{2,3}\s+)?(?:Section\s+|Clause\s+|Article\s+)?(\d+(?:\.\d+)*)\.?\s*[-—:]?\s*(.+)$/i;

  const sections: Array<{ sectionId: string; title: string; bodyLines: string[] }> = [];
  let current: { sectionId: string; title: string; bodyLines: string[] } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (current) current.bodyLines.push("");
      continue;
    }
    if (/^#\s+/.test(trimmed) || /^(?:Doc-ID|Precedence|Parties):/i.test(trimmed)) {
      continue;
    }
    const match = trimmed.match(headingRegex);
    if (match && match[2].length <= 120) {
      if (current) sections.push(current);
      current = {
        sectionId: match[1],
        title: match[2].replace(/\*\*/g, "").trim(),
        bodyLines: [],
      };
    } else if (current) {
      current.bodyLines.push(trimmed);
    }
  }
  if (current) sections.push(current);

  // Fallback if document had no numbered headings
  if (sections.length === 0 && content.trim().length > 0) {
    sections.push({
      sectionId: "1",
      title: doc.title,
      bodyLines: [content.trim()],
    });
  }

  return sections.map((s) => {
    const body = s.bodyLines.join("\n").trim();
    const id = `${doc.id}-${s.sectionId}`;
    return {
      id,
      docId: doc.id,
      sectionId: s.sectionId,
      title: s.title,
      body,
      capAmount: extractCapAmount(`${s.title}. ${body}`),
      noticeDays: extractNoticeDays(body),
      governingLaw: extractGoverningLaw(body),
      topic: inferTopic(s.title, body),
      embedding: embedText(`${s.title} ${body}`),
    };
  });
}

function normalizeTermId(name: string): string {
  return `TERM-${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

export function parseContractBundle(
  inputs: RawDocumentInput[],
  meta?: { id?: string; name?: string; description?: string }
): ContractBundle {
  const documents: DocumentNode[] = [];
  const clauses: ClauseNode[] = [];
  const definedTermsMap = new Map<string, DefinedTermNode>();
  const partiesMap = new Map<string, PartyNode>();
  const deadlines: DeadlineNode[] = [];
  const missingSectionsMap = new Map<string, MissingSectionNode>();
  const citations: CitationEdge[] = [];
  const amendments: AmendmentEdge[] = [];
  const termUsages: TermUsageEdge[] = [];

  const usedDocIds = new Set<string>();
  for (const input of inputs) {
    const docMeta = inferDocMeta(input);
    let uniqueDocId = docMeta.id;
    if (usedDocIds.has(uniqueDocId)) {
      let suffix = 2;
      const base = uniqueDocId.replace(/\d+$/, "") || uniqueDocId;
      while (usedDocIds.has(`${base}${suffix}`)) {
        suffix += 1;
      }
      uniqueDocId = `${base}${suffix}`;
    }
    usedDocIds.add(uniqueDocId);

    const doc: DocumentNode = {
      id: uniqueDocId,
      title: docMeta.title,
      docType: docMeta.docType,
      precedence: docMeta.precedence,
      filename: input.filename,
    };
    documents.push(doc);

    // Extract Parties header if present
    const partyLine = input.content.match(/^Parties:\s*(.+)$/im)?.[1];
    if (partyLine) {
      for (const rawParty of partyLine.split(";")) {
        const pMatch = rawParty.trim().match(/^(.+?)\s*\(([^)]+)\)$/);
        if (pMatch) {
          const name = pMatch[1].trim();
          const role = pMatch[2].trim();
          const pid = `PARTY-${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
          if (!partiesMap.has(pid)) {
            partiesMap.set(pid, { id: pid, name, role });
          }
        }
      }
    }

    const docClauses = splitIntoClauses(doc, input.content);
    clauses.push(...docClauses);
  }

  // Sort documents by precedence ascending for deterministic base-definition resolution
  const docById = new Map(documents.map((d) => [d.id, d]));
  const clausesByDocAndSection = new Map<string, ClauseNode>();
  for (const c of clauses) {
    clausesByDocAndSection.set(`${c.docId}:${c.sectionId}`, c);
  }

  // Pass 1: Extract explicit Defined Terms (prefer lower-precedence base definition as canonical node)
  const sortedClausesAsc = [...clauses].sort(
    (a, b) => (docById.get(a.docId)?.precedence ?? 1) - (docById.get(b.docId)?.precedence ?? 1)
  );

  const defRegex = /[""“]([A-Z][A-Za-z0-9\s-]{1,40})[""”]\s+(?:means|shall\s+mean|is\s+defined\s+as|refers\s+to)\s+([^.\n]+(?:\.[^.\n]+)?)/g;

  for (const clause of sortedClausesAsc) {
    const isAmendmentClause = /\b(?:amends?|modif(?:y|ies)|replaces?|expands?|supersedes?)\b/i.test(
      `${clause.title} ${clause.body}`
    );
    let match: RegExpExecArray | null;
    defRegex.lastIndex = 0;
    while ((match = defRegex.exec(clause.body)) !== null) {
      const termName = match[1].trim();
      const definition = match[2].trim();
      const termId = normalizeTermId(termName);

      if (!definedTermsMap.has(termId) && !isAmendmentClause) {
        definedTermsMap.set(termId, {
          id: termId,
          name: termName,
          definition,
          definedInDocId: clause.docId,
          definedInClauseId: clause.id,
        });
      } else if (definedTermsMap.has(termId) && isAmendmentClause) {
        amendments.push({
          fromClauseId: clause.id,
          targetType: "DefinedTerm",
          targetId: termId,
          kind: "MODIFIES",
          summary: `Redefines "${termName}": ${definition}`,
        });
      }
    }
  }

  // Pass 2: Extract explicit AMENDS edges (both DefinedTerm amendments and Clause amendments)
  for (const clause of clauses) {
    const docPrec = docById.get(clause.docId)?.precedence ?? 1;

    // Term amendment mentions without inline "means"
    const termAmendRegex =
      /\b(?:amends?|modifies|expands?|replaces?|redefines?)\s+(?:the\s+definition\s+of\s+)?[""“]([A-Z][A-Za-z0-9\s-]{1,40})[""”]/gi;
    let tm: RegExpExecArray | null;
    while ((tm = termAmendRegex.exec(clause.body)) !== null) {
      const termId = normalizeTermId(tm[1].trim());
      if (
        definedTermsMap.has(termId) &&
        !amendments.some((a) => a.fromClauseId === clause.id && a.targetId === termId)
      ) {
        amendments.push({
          fromClauseId: clause.id,
          targetType: "DefinedTerm",
          targetId: termId,
          kind: "MODIFIES",
          summary: clause.title,
        });
      }
    }

    // Clause amendment / deletion / supersession
    const clauseAmendRegex =
      /\b(amends?|modifies|replaces?|supersedes?|deletes?|strikes?)\s+(?:Section|Clause)\s+(\d+(?:\.\d+)*)(?:\s+of\s+(?:the\s+)?([A-Z0-9-]+))?/gi;
    let cm: RegExpExecArray | null;
    while ((cm = clauseAmendRegex.exec(clause.body)) !== null) {
      const verb = cm[1].toLowerCase();
      const targetSec = cm[2];
      const docHint = cm[3]?.toUpperCase();
      const kind: AmendmentEdge["kind"] = verb.startsWith("del") || verb.startsWith("strik")
        ? "DELETES"
        : verb.startsWith("super")
          ? "SUPERSEDES"
          : verb.startsWith("repl")
            ? "REPLACES"
            : "MODIFIES";

      const targetClause = resolveClauseRef(
        targetSec,
        docHint,
        clause.docId,
        clausesByDocAndSection,
        clauses,
        docById,
        docPrec
      );
      if (targetClause && targetClause.id !== clause.id) {
        if (!amendments.some((a) => a.fromClauseId === clause.id && a.targetId === targetClause.id)) {
          amendments.push({
            fromClauseId: clause.id,
            targetType: "Clause",
            targetId: targetClause.id,
            kind,
            summary: `${kind} ${targetClause.id}`,
          });
        }
      }
    }
  }

  // Pass 3: Extract CITES / CITES_MISSING edges
  const citeRegex =
    /\b(?:([A-Z]{2,8}(?:-\d+)?)\s+)?(?:Section|Clause|§)\s*(\d+(?:\.\d+)*)(?:\s+of\s+(?:the\s+)?([A-Z]{2,8}(?:-\d+)?))?/g;

  for (const clause of clauses) {
    let match: RegExpExecArray | null;
    citeRegex.lastIndex = 0;
    while ((match = citeRegex.exec(clause.body)) !== null) {
      const docHint = (match[1] ?? match[3])?.toUpperCase();
      const sec = match[2];
      const rawRef = match[0].trim();

      // Skip self-citation
      if ((!docHint || docHint === clause.docId) && sec === clause.sectionId) {
        continue;
      }

      const target = resolveClauseRef(
        sec,
        docHint,
        clause.docId,
        clausesByDocAndSection,
        clauses,
        docById
      );

      if (target) {
        // Don't double-count an amendment target as a regular citation if it's a DELETES
        const isDelete = amendments.some(
          (a) => a.fromClauseId === clause.id && a.targetId === target.id && a.kind === "DELETES"
        );
        if (
          !isDelete &&
          !citations.some((c) => c.fromClauseId === clause.id && c.toClauseId === target.id)
        ) {
          citations.push({
            fromClauseId: clause.id,
            toClauseId: target.id,
            rawRef,
          });
        }
      } else {
        const missingId = `MISSING-${docHint ?? clause.docId}-${sec}`;
        if (!missingSectionsMap.has(missingId)) {
          missingSectionsMap.set(missingId, {
            id: missingId,
            sectionId: sec,
            docHint: docHint ?? clause.docId,
          });
        }
        if (
          !citations.some(
            (c) => c.fromClauseId === clause.id && c.missingSectionId === missingId
          )
        ) {
          citations.push({
            fromClauseId: clause.id,
            missingSectionId: missingId,
            rawRef,
          });
        }
      }
    }
  }

  // Pass 4: Extract USES_TERM edges (both defined terms and undefined capitalized quoted terms)
  const undefinedQuoteRegex = /[""“]([A-Z][A-Za-z0-9\s-]{2,36})[""”]/g;
  for (const clause of clauses) {
    // Link known defined terms
    for (const term of definedTermsMap.values()) {
      if (term.definedInClauseId === clause.id) continue;
      // Skip if this clause is already amending the term
      if (amendments.some((a) => a.fromClauseId === clause.id && a.targetId === term.id)) {
        continue;
      }
      const escaped = term.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`\\b${escaped}s?\\b`).test(clause.body)) {
        termUsages.push({ clauseId: clause.id, termId: term.id });
      }
    }

    // Detect explicitly referenced Title-Case terms in quotes that have NO definition
    // Skip ALL-CAPS warranty disclaimers like "AS IS" or "AS AVAILABLE"
    let uMatch: RegExpExecArray | null;
    undefinedQuoteRegex.lastIndex = 0;
    while ((uMatch = undefinedQuoteRegex.exec(clause.body)) !== null) {
      const candidate = uMatch[1].trim();
      if (candidate.split(/\s+/).length > 4) continue;
      if (candidate === candidate.toUpperCase()) continue;
      const termId = normalizeTermId(candidate);
      if (!definedTermsMap.has(termId)) {
        definedTermsMap.set(termId, {
          id: termId,
          name: candidate,
          definition: "",
          definedInDocId: null,
          definedInClauseId: null,
        });
      }
      const termNode = definedTermsMap.get(termId)!;
      if (
        !termNode.definedInClauseId &&
        !termUsages.some((u) => u.clauseId === clause.id && u.termId === termId)
      ) {
        termUsages.push({ clauseId: clause.id, termId });
      }
    }
  }

  // Pass 5: Extract Deadlines from clauses with noticeDays
  for (const clause of clauses) {
    if (clause.noticeDays != null) {
      deadlines.push({
        id: `DEADLINE-${clause.id}`,
        label: `${clause.title} (${clause.noticeDays}d)`,
        days: clause.noticeDays,
        triggerClauseId: clause.id,
      });
    }
  }

  return {
    id: meta?.id ?? "custom-bundle",
    name: meta?.name ?? "Uploaded Contract Bundle",
    description: meta?.description ?? `Parsed ${documents.length} documents (${clauses.length} clauses)`,
    documents,
    clauses,
    definedTerms: Array.from(definedTermsMap.values()),
    parties: Array.from(partiesMap.values()),
    deadlines,
    missingSections: Array.from(missingSectionsMap.values()),
    citations,
    amendments,
    termUsages,
  };
}

function resolveClauseRef(
  sectionId: string,
  docHint: string | undefined,
  currentDocId: string,
  byDocAndSec: Map<string, ClauseNode>,
  allClauses: ClauseNode[],
  docById: Map<string, DocumentNode>,
  preferLowerThanPrec?: number
): ClauseNode | undefined {
  if (docHint) {
    const exact = byDocAndSec.get(`${docHint}:${sectionId}`);
    if (exact) return exact;
    // Partial prefix match (e.g. "SOW" matching "SOW-2026")
    for (const doc of docById.values()) {
      if (doc.id.startsWith(docHint) || doc.docType === docHint) {
        const hit = byDocAndSec.get(`${doc.id}:${sectionId}`);
        if (hit) return hit;
      }
    }
    return undefined;
  }

  const sameDoc = byDocAndSec.get(`${currentDocId}:${sectionId}`);
  if (sameDoc && preferLowerThanPrec === undefined) return sameDoc;

  // Fall back to lower-precedence document if amending, or unique match across bundle
  const matches = allClauses.filter((c) => c.sectionId === sectionId);
  if (preferLowerThanPrec !== undefined) {
    const lower = matches.find(
      (c) => (docById.get(c.docId)?.precedence ?? 1) < preferLowerThanPrec
    );
    if (lower) return lower;
  }
  return matches.length === 1 ? matches[0] : sameDoc;
}
