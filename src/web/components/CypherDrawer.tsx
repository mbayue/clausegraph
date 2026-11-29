import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Play, Terminal } from "lucide-react";
import type { RelateEngine } from "../../core/relateEngine.ts";
import { TRAP_QUERIES } from "../../core/traps.ts";

interface CypherDrawerProps {
  engine: RelateEngine | null;
  activeQuery: string;
  open: boolean;
  onToggle: () => void;
}

const PRESETS = [
  { label: "Shadow overrides", query: TRAP_QUERIES.SHADOW_DEFINITION_OVERRIDE },
  { label: "Precedence clashes", query: TRAP_QUERIES.PRECEDENCE_CLASH },
  { label: "Dangling citations", query: TRAP_QUERIES.DANGLING_CITATION },
  { label: "Undefined terms", query: TRAP_QUERIES.UNDEFINED_TERM_RISK },
  {
    label: "All documents",
    query: `MATCH (d:Document)-[:CONTAINS]->(c:Clause)\nRETURN d.id AS doc, d.precedence AS tier, c.id AS clause, c.title AS title, c.cap_amount AS cap, c.notice_days AS notice\nORDER BY d.precedence, c.id`,
  },
];

export function CypherDrawer({ engine, activeQuery, open, onToggle }: CypherDrawerProps) {
  const [query, setQuery] = useState(activeQuery || PRESETS[0].query);
  const [outputText, setOutputText] = useState<string>("");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number | null>(null);
  const [rowCount, setRowCount] = useState<number | null>(null);
  const [runCount, setRunCount] = useState(0);
  const [justRan, setJustRan] = useState(false);

  useEffect(() => {
    if (activeQuery) {
      setQuery(activeQuery);
      if (open && engine) {
        runQuery(activeQuery);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeQuery]);

  const runQuery = (qToRun?: string) => {
    if (!engine) return;
    const cypher = qToRun ?? query;
    const t0 = performance.now();
    try {
      const { envelope, rendered } = engine.executeAndRender(cypher);
      setElapsedMs(Math.round((performance.now() - t0) * 10) / 10);
      setRunCount((c) => c + 1);
      setJustRan(true);
      setTimeout(() => setJustRan(false), 500);

      if (envelope.error) {
        setErrorText(envelope.error);
        setOutputText("");
        setRowCount(null);
      } else {
        const count = envelope.rows?.length ?? 0;
        setRowCount(count);
        setErrorText(null);
        if (count === 0) {
          setOutputText(
            "0 rows matched.\n(If you struck a clause in What-If Simulation, that trap may now be resolved. Try another preset.)"
          );
        } else {
          setOutputText(rendered.text || JSON.stringify(envelope.rows ?? [], null, 2));
        }
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
      setOutputText("");
      setRowCount(null);
    }
  };

  useEffect(() => {
    if (open && engine) {
      runQuery(query);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, engine]);

  return (
    <div className="border-t border-[#1E293B] bg-[#0F172A] text-[#E2E8F0] shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full px-5 py-2.5 flex items-center justify-between text-[13px] hover:bg-[#1E293B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#60A5FA] smooth-interactive cursor-pointer"
      >
        <div className="flex items-center gap-2.5">
          <Terminal className="w-4 h-4 text-[#60A5FA]" aria-hidden="true" />
          <span className="font-semibold text-white">Relate Cypher console</span>
          <span className="text-[#94A3B8] hidden sm:inline">
            Query the in-browser contract graph directly
          </span>
        </div>
        <div className="flex items-center gap-3">
          {elapsedMs !== null && (
            <span className="font-mono-code text-[13px] text-[#4ADE80]">{elapsedMs}ms</span>
          )}
          {open ? (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-4 h-4" aria-hidden="true" />
          )}
        </div>
      </button>

      {open && (
        <div className="px-5 pb-4 pt-1 grid grid-cols-1 lg:grid-cols-2 gap-4 h-[230px]">
          <div className="flex flex-col gap-2 min-h-0">
            <div className="flex items-center justify-between gap-2">
              <select
                name="cypherPreset"
                aria-label="Choose preset Cypher query"
                onChange={(e) => {
                  const found = PRESETS.find((p) => p.label === e.target.value);
                  if (found) {
                    setQuery(found.query);
                    runQuery(found.query);
                  }
                }}
                defaultValue=""
                className="text-[13px] bg-[#1E293B] border border-[#334155] rounded-md px-2.5 py-1 text-[#F8FAFC] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
              >
                <option value="" disabled>
                  Load preset query…
                </option>
                {PRESETS.map((p) => (
                  <option key={p.label} value={p.label}>
                    {p.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => runQuery()}
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold px-3 py-1 rounded-md bg-[#1D4ED8] hover:bg-[#2563EB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA] text-white smooth-interactive cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Run Cypher
              </button>
            </div>
            <textarea
              name="cypherQuery"
              aria-label="Cypher query editor"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  runQuery();
                }
              }}
              spellCheck={false}
              className="flex-1 w-full rounded-md border border-[#334155] bg-[#020617] p-3 font-mono-code text-[13px] text-[#F8FAFC] resize-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#60A5FA]"
            />
          </div>

          <div className="flex flex-col min-h-0">
            <div
              aria-live="polite"
              className="flex items-center justify-between text-[13px] text-[#94A3B8] mb-1.5"
            >
              <span>Query output</span>
              {runCount > 0 && (
                <span
                  className={`smooth-interactive ${
                    justRan ? "text-[#4ADE80] font-semibold" : "text-[#94A3B8]"
                  }`}
                >
                  Run #{runCount}
                  {rowCount !== null ? ` · ${rowCount} row${rowCount === 1 ? "" : "s"}` : ""}
                  {elapsedMs !== null ? ` · ${elapsedMs}ms` : ""}
                </span>
              )}
            </div>
            <pre
              className={`flex-1 overflow-auto overscroll-contain rounded-md border bg-[#020617] p-3 font-mono-code text-[13px] leading-relaxed text-[#E2E8F0] whitespace-pre smooth-interactive ${
                justRan ? "border-[#4ADE80]" : "border-[#334155]"
              }`}
            >
              {errorText ? `Error: ${errorText}` : outputText || "Click Run Cypher to execute."}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
