import { MarkerType, type Edge, type Node } from "@xyflow/react";
import type { ClauseNode, ContractBundle, DefinedTermNode, MissingSectionNode, Trap } from "../core/types.ts";

export interface ClauseFlowNodeData extends Record<string, unknown> {
  clause: ClauseNode;
  docTitle: string;
  precedence: number;
  highlighted: boolean;
  dimmed: boolean;
  selected: boolean;
  trapSeverity?: "CRITICAL" | "HIGH" | "MEDIUM";
}

export interface TermFlowNodeData extends Record<string, unknown> {
  term: DefinedTermNode;
  undefinedRisk: boolean;
  amended: boolean;
  highlighted: boolean;
  dimmed: boolean;
}

export interface MissingFlowNodeData extends Record<string, unknown> {
  missing: MissingSectionNode;
  highlighted: boolean;
  dimmed: boolean;
}

export interface TierHeaderNodeData extends Record<string, unknown> {
  label: string;
  sublabel: string;
  tier: number;
}

export interface GraphFocusOverride {
  nodeIds: string[];
  edges: Array<{ source: string; target: string; label: string }>;
}

export function buildFlowGraph(
  bundle: ContractBundle,
  traps: Trap[],
  activeTrap: Trap | null,
  selectedClauseId: string | null,
  searchFocus?: GraphFocusOverride | null
): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [];
  const edges: Edge[] = [];

  const highlightedNodes = new Set<string>(
    searchFocus ? searchFocus.nodeIds : (activeTrap?.involvedNodeIds ?? [])
  );
  const hasFocus = Boolean(searchFocus) || activeTrap !== null;

  // Map clause -> highest trap severity touching it
  const clauseSeverity = new Map<string, "CRITICAL" | "HIGH" | "MEDIUM">();
  const sevRank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2 };
  for (const t of traps) {
    for (const cid of t.involvedClauseIds) {
      const prev = clauseSeverity.get(cid);
      if (!prev || sevRank[t.severity] < sevRank[prev]) {
        clauseSeverity.set(cid, t.severity);
      }
    }
  }

  // Group documents by precedence tier ascending (left -> right)
  const tiers = Array.from(new Set(bundle.documents.map((d) => d.precedence))).sort((a, b) => a - b);
  const colWidth = 310;
  const rowGap = 152;
  const startY = 82;

  tiers.forEach((tier, colIdx) => {
    const tierDocs = bundle.documents.filter((d) => d.precedence === tier);
    const x = colIdx * colWidth + 40;

    nodes.push({
      id: `TIER-HEADER-${tier}`,
      type: "tierHeader",
      position: { x, y: 12 },
      width: 248,
      height: 50,
      draggable: false,
      selectable: false,
      data: {
        label: `Tier ${tier} · ${tierDocs.map((d) => d.id).join(" / ")}`,
        sublabel: tier === 1 ? "Base Agreement" : tier === 2 ? "Schedules & Policies" : "Superseding Addenda",
        tier,
      } satisfies TierHeaderNodeData,
    });

    let yCursor = startY;
    for (const doc of tierDocs) {
      const docClauses = bundle.clauses.filter((c) => c.docId === doc.id);
      for (const clause of docClauses) {
        const isHighlighted = highlightedNodes.has(clause.id);
        nodes.push({
          id: clause.id,
          type: "clauseNode",
          position: { x, y: yCursor },
          width: 248,
          height: 112,
          data: {
            clause,
            docTitle: doc.title,
            precedence: doc.precedence,
            highlighted: isHighlighted,
            dimmed: hasFocus && !isHighlighted,
            selected: selectedClauseId === clause.id,
            trapSeverity: clauseSeverity.get(clause.id),
          } satisfies ClauseFlowNodeData,
        });
        yCursor += rowGap;
      }
    }
  });

  // Lane for DefinedTerms & MissingSections on the far right
  const auxX = tiers.length * colWidth + 60;
  let auxY = startY;

  if (bundle.definedTerms.length > 0 || bundle.missingSections.length > 0) {
    nodes.push({
      id: "TIER-HEADER-AUX",
      type: "tierHeader",
      position: { x: auxX, y: 12 },
      width: 248,
      height: 50,
      draggable: false,
      selectable: false,
      data: {
        label: "Terms & Ghosts",
        sublabel: "Defined Terms & Missing Citations",
        tier: 99,
      } satisfies TierHeaderNodeData,
    });
  }

  for (const term of bundle.definedTerms) {
    const isHighlighted = highlightedNodes.has(term.id);
    const isAmended = bundle.amendments.some(
      (a) => a.targetType === "DefinedTerm" && a.targetId === term.id
    );
    nodes.push({
      id: term.id,
      type: "termNode",
      position: { x: auxX, y: auxY },
      width: 232,
      height: 68,
      data: {
        term,
        undefinedRisk: !term.definedInClauseId,
        amended: isAmended,
        highlighted: isHighlighted,
        dimmed: hasFocus && !isHighlighted,
      } satisfies TermFlowNodeData,
    });
    auxY += 106;
  }

  for (const missing of bundle.missingSections) {
    const isHighlighted = highlightedNodes.has(missing.id);
    nodes.push({
      id: missing.id,
      type: "missingNode",
      position: { x: auxX, y: auxY },
      width: 232,
      height: 68,
      data: {
        missing,
        highlighted: isHighlighted,
        dimmed: hasFocus && !isHighlighted,
      } satisfies MissingFlowNodeData,
    });
    auxY += 106;
  }

  const activeEdgeKeys = new Set(
    (searchFocus ? searchFocus.edges : (activeTrap?.involvedEdges ?? [])).map(
      (e) => `${e.source}->${e.target}`
    )
  );

  // Structural edges: DEFINES
  for (const term of bundle.definedTerms) {
    if (!term.definedInClauseId) continue;
    const isHit = activeEdgeKeys.has(`${term.definedInClauseId}->${term.id}`);
    edges.push({
      id: `def-${term.definedInClauseId}-${term.id}`,
      source: term.definedInClauseId,
      target: term.id,
      label: "DEFINES",
      style: {
        stroke: isHit ? "#15803D" : "#A8A29E",
        strokeWidth: isHit ? 2.5 : 1.25,
        opacity: hasFocus && !isHit ? 0.2 : 0.85,
      },
      labelStyle: { fontSize: 9, fill: "#57534E", fontFamily: "JetBrains Mono, monospace" },
      markerEnd: { type: MarkerType.ArrowClosed, color: isHit ? "#15803D" : "#A8A29E" },
    });
  }

  // USES_TERM
  for (const u of bundle.termUsages) {
    const isHit = activeEdgeKeys.has(`${u.clauseId}->${u.termId}`);
    edges.push({
      id: `use-${u.clauseId}-${u.termId}`,
      source: u.clauseId,
      target: u.termId,
      label: "USES_TERM",
      animated: isHit,
      style: {
        stroke: isHit ? "#C81E1E" : "#94A3B8",
        strokeWidth: isHit ? 2.5 : 1.25,
        opacity: hasFocus && !isHit ? 0.18 : 0.85,
      },
      labelStyle: {
        fontSize: 9,
        fill: isHit ? "#C81E1E" : "#64748B",
        fontWeight: isHit ? 700 : 500,
        fontFamily: "JetBrains Mono, monospace",
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: isHit ? "#C81E1E" : "#94A3B8" },
    });
  }

  // AMENDS
  for (const a of bundle.amendments) {
    const isHit = activeEdgeKeys.has(`${a.fromClauseId}->${a.targetId}`);
    edges.push({
      id: `amend-${a.fromClauseId}-${a.targetId}`,
      source: a.fromClauseId,
      target: a.targetId,
      label: "AMENDS",
      animated: isHit,
      style: {
        stroke: isHit ? "#C81E1E" : "#D97706",
        strokeWidth: isHit ? 2.8 : 1.8,
        opacity: hasFocus && !isHit ? 0.2 : 0.95,
      },
      labelStyle: {
        fontSize: 9,
        fill: isHit ? "#C81E1E" : "#B45309",
        fontWeight: 700,
        fontFamily: "JetBrains Mono, monospace",
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: isHit ? "#C81E1E" : "#D97706" },
    });
  }

  // CITES & CITES_MISSING
  for (const c of bundle.citations) {
    const target = c.toClauseId ?? c.missingSectionId;
    if (!target) continue;
    const isMissing = Boolean(c.missingSectionId);
    const isHit = activeEdgeKeys.has(`${c.fromClauseId}->${target}`);
    edges.push({
      id: `cite-${c.fromClauseId}-${target}`,
      source: c.fromClauseId,
      target,
      label: isMissing ? "CITES_MISSING" : "CITES",
      animated: isHit || isMissing,
      style: {
        stroke: isMissing || isHit ? "#C81E1E" : "#64748B",
        strokeWidth: isHit ? 2.5 : isMissing ? 2 : 1.4,
        strokeDasharray: isMissing ? "5 4" : undefined,
        opacity: hasFocus && !isHit ? 0.18 : 0.9,
      },
      labelStyle: {
        fontSize: 9,
        fill: isMissing || isHit ? "#C81E1E" : "#475569",
        fontWeight: isMissing || isHit ? 700 : 500,
        fontFamily: "JetBrains Mono, monospace",
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: isMissing || isHit ? "#C81E1E" : "#64748B",
      },
    });
  }

  // Virtual Trap Overlay Edges (Precedence Clash & Semantic Contradiction)
  for (const t of traps) {
    if (
      t.category !== "PRECEDENCE_CLASH" &&
      t.category !== "SILENT_SEMANTIC_CONTRADICTION"
    ) {
      continue;
    }
    const isThisTrap = activeTrap?.id === t.id;
    for (const e of t.involvedEdges) {
      const color = t.category === "PRECEDENCE_CLASH" ? "#DC2626" : "#B45309";
      edges.push({
        id: `trap-${t.id}-${e.source}-${e.target}`,
        source: e.source,
        target: e.target,
        label: e.label,
        animated: true,
        style: {
          stroke: color,
          strokeWidth: isThisTrap ? 3 : 1.75,
          strokeDasharray: "6 4",
          opacity: hasFocus && !isThisTrap ? 0.16 : 0.95,
        },
        labelStyle: {
          fontSize: 10,
          fill: color,
          fontWeight: 700,
          fontFamily: "JetBrains Mono, monospace",
        },
        labelBgStyle: { fill: "#FFFFFF", fillOpacity: 0.94 },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      });
    }
  }

  return { nodes, edges };
}
