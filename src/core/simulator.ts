import { seedRelateEngine } from "./seeder.ts";
import { detectTraps } from "./traps.ts";
import type { ContractBundle, RedlineMutation, SimulationResult, Trap } from "./types.ts";

export function setDocumentPrecedence(
  bundle: ContractBundle,
  docId: string,
  precedence: number
): ContractBundle {
  const clamped = Math.max(1, Math.min(5, Math.round(precedence)));
  const clone: ContractBundle = structuredClone(bundle);
  const doc = clone.documents.find((d) => d.id === docId);
  if (doc) {
    doc.precedence = clamped;
  }
  return clone;
}

export function mergeParamOverride(
  mutations: RedlineMutation[],
  clauseId: string,
  patch: { capAmount?: number | null; noticeDays?: number | null; governingLaw?: string | null }
): RedlineMutation[] {
  const existing = mutations.find(
    (m): m is Extract<RedlineMutation, { type: "override_param" }> =>
      m.type === "override_param" && m.clauseId === clauseId
  );
  const rest = mutations.filter(
    (m) => !(m.type === "override_param" && m.clauseId === clauseId)
  );
  return [
    ...rest,
    {
      type: "override_param",
      clauseId,
      ...(existing?.capAmount !== undefined ? { capAmount: existing.capAmount } : {}),
      ...(existing?.noticeDays !== undefined ? { noticeDays: existing.noticeDays } : {}),
      ...(existing?.governingLaw !== undefined ? { governingLaw: existing.governingLaw } : {}),
      ...patch,
    },
  ];
}

export function applyRedlineMutations(
  bundle: ContractBundle,
  mutations: RedlineMutation[]
): ContractBundle {
  const clone: ContractBundle = structuredClone(bundle);

  for (const mut of mutations) {
    if (mut.type === "strike_clause") {
      const struck = clone.clauses.find((c) => c.id === mut.clauseId);
      if (!struck) continue;

      clone.clauses = clone.clauses.filter((c) => c.id !== mut.clauseId);
      clone.amendments = clone.amendments.filter(
        (a) => a.fromClauseId !== mut.clauseId && a.targetId !== mut.clauseId
      );
      clone.termUsages = clone.termUsages.filter((u) => u.clauseId !== mut.clauseId);
      clone.deadlines = clone.deadlines.filter((d) => d.triggerClauseId !== mut.clauseId);

      for (const term of clone.definedTerms) {
        if (term.definedInClauseId === mut.clauseId) {
          term.definedInClauseId = null;
          term.definedInDocId = null;
        }
      }

      // Remove outgoing citations from the struck clause
      clone.citations = clone.citations.filter((c) => c.fromClauseId !== mut.clauseId);

      // Convert any incoming citations to the struck clause into CITES_MISSING -> MissingSection!
      const missingId = `MISSING-${struck.docId}-${struck.sectionId}`;
      let createdMissing = false;
      for (const cite of clone.citations) {
        if (cite.toClauseId === mut.clauseId) {
          cite.toClauseId = undefined;
          cite.missingSectionId = missingId;
          createdMissing = true;
        }
      }
      if (createdMissing && !clone.missingSections.some((m) => m.id === missingId)) {
        clone.missingSections.push({
          id: missingId,
          sectionId: struck.sectionId,
          docHint: struck.docId,
        });
      }
    } else if (mut.type === "revert_term") {
      clone.amendments = clone.amendments.filter(
        (a) => !(a.targetType === "DefinedTerm" && a.targetId === mut.termId)
      );
    } else if (mut.type === "override_param") {
      const target = clone.clauses.find((c) => c.id === mut.clauseId);
      if (!target) continue;
      if (mut.capAmount !== undefined) target.capAmount = mut.capAmount;
      if (mut.noticeDays !== undefined) target.noticeDays = mut.noticeDays;
      if (mut.governingLaw !== undefined) target.governingLaw = mut.governingLaw;
    }
  }

  return clone;
}

export function runWhatIfSimulationWithEngine(
  bundle: ContractBundle,
  mutations: RedlineMutation[],
  existingBaselineTraps?: Trap[]
): { simulation: SimulationResult; engine: ReturnType<typeof seedRelateEngine> } {
  let baselineTraps = existingBaselineTraps;
  if (!baselineTraps) {
    const tmpBase = seedRelateEngine(bundle);
    try {
      baselineTraps = detectTraps(tmpBase, bundle);
    } finally {
      tmpBase.dispose();
    }
  }

  const start = performance.now();
  const mutatedBundle = applyRedlineMutations(bundle, mutations);
  const ephemeralEngine = seedRelateEngine(mutatedBundle);
  let simulatedTraps: Trap[];
  try {
    simulatedTraps = detectTraps(ephemeralEngine, mutatedBundle);
  } catch (err) {
    ephemeralEngine.dispose();
    throw err;
  }
  const elapsedMs = Math.round((performance.now() - start) * 10) / 10;

  const baseIds = new Set(baselineTraps.map((t) => t.id));
  const simIds = new Set(simulatedTraps.map((t) => t.id));

  const resolvedTraps = baselineTraps.filter((t) => !simIds.has(t.id));
  const newTraps = simulatedTraps.filter((t) => !baseIds.has(t.id));
  const persistingTraps = simulatedTraps.filter((t) => baseIds.has(t.id));

  return {
    engine: ephemeralEngine,
    simulation: {
      baselineTraps,
      simulatedTraps,
      resolvedTraps,
      newTraps,
      persistingTraps,
      elapsedMs,
      mutations,
      mutatedBundle,
    },
  };
}

export function runWhatIfSimulation(
  bundle: ContractBundle,
  mutations: RedlineMutation[],
  existingBaselineTraps?: Trap[]
): SimulationResult {
  const { simulation, engine } = runWhatIfSimulationWithEngine(
    bundle,
    mutations,
    existingBaselineTraps
  );
  engine.dispose();
  return simulation;
}

export function generateRedlineMemo(bundle: ContractBundle, sim: SimulationResult): string {
  const lines: string[] = [];
  lines.push(`# Surgical Redline Memo — ${bundle.name}`);
  lines.push("");
  lines.push(
    `**Simulation Summary:** ${sim.resolvedTraps.length} trap(s) resolved · ${sim.newTraps.length} new trap(s) introduced · ${sim.persistingTraps.length} remaining (verified in ${sim.elapsedMs}ms via Relate WASM)`
  );
  lines.push("");
  lines.push("## Proposed Redline Mutations");
  if (sim.mutations.length === 0) {
    lines.push("- _No mutations applied (baseline inspection)._");
  } else {
    for (const m of sim.mutations) {
      if (m.type === "strike_clause") {
        const c = bundle.clauses.find((cl) => cl.id === m.clauseId);
        lines.push(`- **Strike Clause \`${m.clauseId}\`** (${c?.title ?? "Unknown"}) in \`${c?.docId ?? ""}\``);
      } else if (m.type === "revert_term") {
        const t = bundle.definedTerms.find((dt) => dt.id === m.termId);
        lines.push(`- **Revert Defined Term \`${t?.name ?? m.termId}\`** to its base document definition`);
      } else if (m.type === "override_param") {
        const parts: string[] = [];
        if (m.capAmount !== undefined) parts.push(`cap_amount = ${m.capAmount}`);
        if (m.noticeDays !== undefined) parts.push(`notice_days = ${m.noticeDays}d`);
        if (m.governingLaw !== undefined) parts.push(`governing_law = ${m.governingLaw}`);
        lines.push(`- **Amend Parameters on \`${m.clauseId}\`**: ${parts.join(", ")}`);
      }
    }
  }

  if (sim.resolvedTraps.length > 0) {
    lines.push("");
    lines.push("## Traps Resolved");
    for (const t of sim.resolvedTraps) {
      lines.push(`- **[${t.severity}] ${t.title}** — ${t.summary}`);
    }
  }

  if (sim.newTraps.length > 0) {
    lines.push("");
    lines.push("## ⚠️ New Traps Introduced by This Redline");
    for (const t of sim.newTraps) {
      lines.push(`- **[${t.severity}] ${t.title}** — ${t.summary}`);
    }
  }

  if (sim.persistingTraps.length > 0) {
    lines.push("");
    lines.push("## Remaining Open Traps");
    for (const t of sim.persistingTraps) {
      lines.push(`- **[${t.severity}] ${t.title}** — ${t.summary}`);
    }
  }

  return lines.join("\n");
}
