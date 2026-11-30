import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Node,
  type NodeTypes,
} from "@xyflow/react";
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileText,
  FolderDown,
  RotateCcw,
  Scale,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  generateTrapAdvisory,
  getGroundedClauseIds,
  getProviderHostname,
  isLocalProviderUrl,
  type TrapAdvisory,
} from "../core/ai/advisory.ts";
import { extractWordText } from "../core/docxExtract.ts";
import { EMBEDDING_DIM, EMBEDDING_PROFILES } from "../core/embedder.ts";
import { embedQueryNeural, embedTextsNeural } from "../core/neuralEmbedder.ts";
import { loadNeuralVectors, saveNeuralVectors } from "./neuralVectorStore.ts";
import { parseContractBundle, type RawDocumentInput } from "../core/parser.ts";
import { extractPdfText } from "../core/pdfExtract.ts";
import { initRelateBrowser, type RelateEngine } from "../core/relateEngine.ts";
import { extractZipDocuments } from "../core/zipExtract.ts";
import {
  runHybridContextSearch,
  type HybridSearchResult,
} from "../core/search.ts";
import { bundleToCypherScript, seedRelateEngine } from "../core/seeder.ts";
import {
  generateRedlineMemo,
  mergeParamOverride,
  runWhatIfSimulationWithEngine,
  setDocumentPrecedence,
} from "../core/simulator.ts";
import { detectTraps } from "../core/traps.ts";
import type {
  ContractBundle,
  EmbeddingProfileId,
  RedlineMutation,
  SimulationResult,
  Trap,
} from "../core/types.ts";
import {
  isAiAdvisoryReady,
  loadAiSettings,
  saveAiSettings,
  type StoredAiSettings,
} from "./aiSettings.ts";
import {
  deleteCustomBundle,
  getSavedActiveBundleId,
  loadAllCustomBundles,
  saveActiveBundleId,
  saveCustomBundle,
} from "./bundleStore.ts";
import { AiSettingsModal } from "./components/AiSettingsModal.tsx";
import { CustomSelect, type CustomSelectOption } from "./components/CustomSelect.tsx";
import { CypherDrawer } from "./components/CypherDrawer.tsx";
import {
  ClauseFlowNode,
  MissingFlowNode,
  TermFlowNode,
  TierHeaderNode,
} from "./components/GraphNodes.tsx";
import { SamplePacksList } from "./components/SamplePacksList.tsx";
import { SamplePacksModal } from "./components/SamplePacksModal.tsx";
import { buildFlowGraph } from "./graphLayout.ts";
import type { SampleDocxPack } from "./samplePacks.ts";

const NODE_TYPES: NodeTypes = {
  clauseNode: ClauseFlowNode,
  termNode: TermFlowNode,
  missingNode: MissingFlowNode,
  tierHeader: TierHeaderNode,
};

const PRECEDENCE_TIER_OPTIONS: CustomSelectOption[] = [
  { value: "1", shortLabel: "T1", label: "Tier 1", hint: "Base" },
  { value: "2", shortLabel: "T2", label: "Tier 2", hint: "Schedule / DPA" },
  { value: "3", shortLabel: "T3", label: "Tier 3", hint: "Addendum" },
  { value: "4", shortLabel: "T4", label: "Tier 4", hint: "Higher override" },
  { value: "5", shortLabel: "T5", label: "Tier 5", hint: "Highest" },
];

function formatTopicLabel(topic: string | null | undefined): string {
  if (!topic) return "General";
  const lower = topic.replace(/_/g, " ").toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function formatCategoryLabel(category: Trap["category"]): string {
  switch (category) {
    case "SHADOW_DEFINITION_OVERRIDE":
      return "Shadow override";
    case "PRECEDENCE_CLASH":
      return "Precedence clash";
    case "DANGLING_CITATION":
      return "Dangling citation";
    case "SILENT_SEMANTIC_CONTRADICTION":
      return "Semantic contradiction";
    case "UNDEFINED_TERM_RISK":
      return "Undefined term";
  }
}

export function App() {
  const [wasmReady, setWasmReady] = useState(false);
  const [wasmError, setWasmError] = useState<string | null>(null);

  const initialSavedIdRef = useRef<string | null>(getSavedActiveBundleId());
  const hydratedRef = useRef(false);
  const userSelectedRef = useRef(false);

  const [customBundles, setCustomBundles] = useState<ContractBundle[]>([]);
  const [bundleId, setBundleId] = useState<string | null>(null);
  const [baseBundle, setBaseBundle] = useState<ContractBundle | null>(null);
  const [samplesModalOpen, setSamplesModalOpen] = useState(false);

  const [baselineState, setBaselineState] = useState<{
    bundle: ContractBundle;
    engine: RelateEngine;
    traps: Trap[];
    profile: EmbeddingProfileId;
  } | null>(null);
  const [activeEngineState, setActiveEngineState] = useState<{
    engine: RelateEngine;
    profile: EmbeddingProfileId;
  } | null>(null);

  const [mutations, setMutations] = useState<RedlineMutation[]>([]);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);

  const [activeTrapId, setActiveTrapId] = useState<string | null>(null);
  const [selectedClauseId, setSelectedClauseId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<"inspect" | "advisory">("inspect");
  const [mobilePane, setMobilePane] = useState<"traps" | "graph" | "inspector">("graph");
  const [isXl, setIsXl] = useState<boolean>(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 1280px)").matches
      : true
  );
  const [capDraft, setCapDraft] = useState<string>("");
  const [noticeDraft, setNoticeDraft] = useState<string>("");
  const [cypherOpen, setCypherOpen] = useState(false);
  const [copiedMemo, setCopiedMemo] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const uploadInFlightRef = useRef(false);
  const sampleLoadAbortRef = useRef<AbortController | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<HybridSearchResult | null>(
    null
  );
  const [searchError, setSearchError] = useState<string | null>(null);

  const [embeddingProfile, setEmbeddingProfile] = useState<EmbeddingProfileId>(
    () => {
      try {
        return localStorage.getItem("clausegraph.embeddingProfile") ===
          "neural-minilm-384"
          ? "neural-minilm-384"
          : "deterministic-64";
      } catch {
        return "deterministic-64";
      }
    },
  );
  // Persist only user-initiated choices; the offline/failure fallback to 64d
  // stays in-memory so a transient error doesn't drop the 384d preference.
  const chooseEmbeddingProfile = (id: EmbeddingProfileId) => {
    setEmbeddingProfile(id);
    try {
      localStorage.setItem("clausegraph.embeddingProfile", id);
    } catch {
      /* storage unavailable */
    }
  };
  const [neuralState, setNeuralState] = useState<{
    loading: boolean;
    progress?: number;
    error: string | null;
  }>({ loading: false, error: null });
  const neuralVectorCacheRef = useRef<Map<string, number[]>>(new Map());
  const [neuralCacheTick, setNeuralCacheTick] = useState(0);

  const [aiSettings, setAiSettings] = useState<StoredAiSettings>(() =>
    loadAiSettings()
  );
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [advisoryCache, setAdvisoryCache] = useState<
    Record<string, TrapAdvisory>
  >({});
  const [advisoryLoadingKey, setAdvisoryLoadingKey] = useState<string | null>(
    null
  );
  const [advisoryError, setAdvisoryError] = useState<string | null>(null);
  const [copiedRedlineKey, setCopiedRedlineKey] = useState<string | null>(null);
  const advisoryAbortRef = useRef<AbortController | null>(null);
  const memoCopyTimerRef = useRef<number | null>(null);
  const redlineCopyTimerRef = useRef<number | null>(null);

  const inspectTabRef = useRef<HTMLButtonElement | null>(null);
  const advisoryTabRef = useRef<HTMLButtonElement | null>(null);
  const samplesButtonRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mql = window.matchMedia("(min-width: 1280px)");
    setIsXl(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsXl(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  // Hydrate previously uploaded bundles from IndexedDB (empty start otherwise)
  useEffect(() => {
    let cancelled = false;
    loadAllCustomBundles().then((stored) => {
      if (cancelled) return;
      hydratedRef.current = true;
      setCustomBundles((prev) => {
        const inMemoryIds = new Set(prev.map((b) => b.id));
        return [...stored.filter((b) => !inMemoryIds.has(b.id)), ...prev];
      });
      const savedId = initialSavedIdRef.current;
      if (!userSelectedRef.current && savedId) {
        const match = stored.find((b) => b.id === savedId);
        if (match) {
          setBundleId(match.id);
          setBaseBundle(match);
        } else {
          saveActiveBundleId(null);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    saveActiveBundleId(bundleId);
  }, [bundleId]);

  useEffect(() => {
    initRelateBrowser()
      .then(() => setWasmReady(true))
      .catch((err) =>
        setWasmError(err instanceof Error ? err.message : String(err))
      );
  }, []);

  // Populate local MiniLM 384-dim vectors when user opts into neural embeddings
  useEffect(() => {
    if (embeddingProfile !== "neural-minilm-384" || !baseBundle) {
      setNeuralState((prev) =>
        prev.loading ? { loading: false, error: prev.error } : prev
      );
      return;
    }

    const cache = neuralVectorCacheRef.current;
    const missing = baseBundle.clauses.filter(
      (c) => !cache.has(`${c.title}\u0000${c.body}`)
    );
    if (missing.length === 0) {
      setNeuralState((prev) =>
        prev.loading ? { loading: false, error: prev.error } : prev
      );
      return;
    }

    const controller = new AbortController();
    setNeuralState({ loading: true, progress: undefined, error: null });
    const keyOf = (c: { title: string; body: string }) =>
      `${c.title}\u0000${c.body}`;
    loadNeuralVectors(missing.map(keyOf))
      .then((persisted) => {
        if (controller.signal.aborted) return null;
        persisted.forEach((vec, key) => cache.set(key, vec));
        const still = missing.filter((c) => !cache.has(keyOf(c)));
        if (still.length === 0) {
          setNeuralState({ loading: false, error: null });
          setNeuralCacheTick((n) => n + 1);
          return null;
        }
        return embedTextsNeural(
          still.map((c) => `${c.title} ${c.body}`),
          {
            signal: controller.signal,
            onProgress: (info) => {
              if (controller.signal.aborted) return;
              if (typeof info.progress === "number") {
                const pct = Math.round(info.progress);
                setNeuralState((prev) =>
                  prev.progress === pct
                    ? prev
                    : { ...prev, loading: true, progress: pct }
                );
              }
            },
          }
        ).then((vectors) => ({ still, vectors }));
      })
      .then((res) => {
        if (!res || controller.signal.aborted) return;
        const { still, vectors } = res;
        still.forEach((clause, idx) => {
          cache.set(keyOf(clause), vectors[idx]);
        });
        void saveNeuralVectors(
          still.map((clause, idx) => [keyOf(clause), vectors[idx]])
        );
        setNeuralState({ loading: false, error: null });
        setNeuralCacheTick((n) => n + 1);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setNeuralState({
          loading: false,
          error:
            err instanceof Error
              ? err.message
              : "Failed to load local neural embedder.",
        });
        setEmbeddingProfile("deterministic-64");
      });

    return () => {
      controller.abort();
    };
  }, [embeddingProfile, baseBundle]);

  const seededBaseBundle = useMemo<ContractBundle | null>(() => {
    if (!baseBundle) return null;
    const cache = neuralVectorCacheRef.current;
    const allCached =
      embeddingProfile === "neural-minilm-384" &&
      baseBundle.clauses.every((c) => cache.has(`${c.title}\u0000${c.body}`));

    if (allCached) {
      return {
        ...baseBundle,
        embeddingProfile: "neural-minilm-384",
        clauses: baseBundle.clauses.map((c) => ({
          ...c,
          embedding: cache.get(`${c.title}\u0000${c.body}`),
        })),
      };
    }

    return {
      ...baseBundle,
      embeddingProfile: "deterministic-64",
      clauses: baseBundle.clauses.map((c) => ({
        ...c,
        embedding:
          Array.isArray(c.embedding) &&
          c.embedding.length === EMBEDDING_DIM &&
          c.embedding.every((v) => typeof v === "number" && Number.isFinite(v))
            ? c.embedding
            : undefined,
      })),
    };
  }, [baseBundle, embeddingProfile, neuralCacheTick]);

  // Effect 1: Build baseline Relate engine whenever seededBaseBundle changes
  useEffect(() => {
    if (!wasmReady || !seededBaseBundle) {
      setBaselineState(null);
      setActiveEngineState(null);
      setSimulation(null);
      return;
    }
    let createdEngine: RelateEngine | null = null;
    try {
      const baseEngine = seedRelateEngine(seededBaseBundle);
      createdEngine = baseEngine;
      const baseDetected = detectTraps(baseEngine, seededBaseBundle);
      const profile = seededBaseBundle.embeddingProfile ?? "deterministic-64";

      setBaselineState({
        bundle: seededBaseBundle,
        engine: baseEngine,
        traps: baseDetected,
        profile,
      });

      setActiveTrapId((prev) =>
        prev && baseDetected.some((t) => t.id === prev)
          ? prev
          : (baseDetected[0]?.id ?? null)
      );
      setSelectedClauseId((prev) =>
        prev && seededBaseBundle.clauses.some((c) => c.id === prev)
          ? prev
          : (baseDetected[0]?.involvedClauseIds[0] ??
            seededBaseBundle.clauses[0]?.id ??
            null)
      );
    } catch (err) {
      createdEngine?.dispose();
      createdEngine = null;
      setBaselineState(null);
      setActiveEngineState(null);
      setSimulation(null);
      setUploadError(
        err instanceof Error ? err.message : "Failed to load contract graph."
      );
    }
    return () => {
      createdEngine?.dispose();
    };
  }, [wasmReady, seededBaseBundle]);

  // Effect 2: Synchronize active engine + What-If simulation against matching baseline
  useEffect(() => {
    if (
      !wasmReady ||
      !seededBaseBundle ||
      !baselineState ||
      baselineState.bundle !== seededBaseBundle
    ) {
      return;
    }
    if (mutations.length === 0) {
      setActiveEngineState({
        engine: baselineState.engine,
        profile: baselineState.profile,
      });
      setSimulation(null);
      return;
    }
    let simEngine: RelateEngine | null = null;
    try {
      const result = runWhatIfSimulationWithEngine(
        seededBaseBundle,
        mutations,
        baselineState.traps
      );
      simEngine = result.engine;
      setSimulation(result.simulation);
      setActiveEngineState({
        engine: result.engine,
        profile: baselineState.profile,
      });
    } catch (err) {
      simEngine?.dispose();
      simEngine = null;
      setSimulation(null);
      setActiveEngineState({
        engine: baselineState.engine,
        profile: baselineState.profile,
      });
      setUploadError(
        err instanceof Error ? err.message : "Failed to run What-If simulation."
      );
    }
    return () => {
      simEngine?.dispose();
    };
  }, [wasmReady, seededBaseBundle, baselineState, mutations]);

  const baselineTraps = baselineState?.traps ?? [];
  const displayedBundle = simulation ? simulation.mutatedBundle : seededBaseBundle;
  const displayedTraps = simulation ? simulation.simulatedTraps : baselineTraps;

  const activeTrap = useMemo(
    () => displayedTraps.find((t) => t.id === activeTrapId) ?? null,
    [displayedTraps, activeTrapId]
  );

  // Fall back to Inspect tab if trap focus clears or Hybrid Search takes over
  useEffect(() => {
    if (!activeTrap || searchResult) {
      setInspectorTab("inspect");
    }
  }, [activeTrap, searchResult]);

  const selectedClause = useMemo(() => {
    if (!selectedClauseId || !displayedBundle) return null;
    return (
      displayedBundle.clauses.find((c) => c.id === selectedClauseId) ??
      seededBaseBundle?.clauses.find((c) => c.id === selectedClauseId) ??
      null
    );
  }, [displayedBundle, seededBaseBundle, selectedClauseId]);

  const isSelectedStruck = useMemo(
    () =>
      selectedClauseId !== null &&
      mutations.some(
        (m) => m.type === "strike_clause" && m.clauseId === selectedClauseId
      ),
    [mutations, selectedClauseId]
  );

  useEffect(() => {
    setCapDraft(
      selectedClause?.capAmount != null ? String(selectedClause.capAmount) : ""
    );
    setNoticeDraft(
      selectedClause?.noticeDays != null ? String(selectedClause.noticeDays) : ""
    );
  }, [selectedClause?.id, selectedClause?.capAmount, selectedClause?.noticeDays]);

  // Debounced Hybrid Context Search synced with atomic active engine & profile
  useEffect(() => {
    if (!activeEngineState || !searchQuery.trim()) {
      setSearchResult(null);
      setSearchError(null);
      return;
    }
    let cancelled = false;
    const { engine: engineSnapshot, profile: profileSnapshot } = activeEngineState;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          setSearchError(null);
          if (profileSnapshot === "neural-minilm-384") {
            const queryVector = await embedQueryNeural(searchQuery);
            if (cancelled) return;
            setSearchResult(
              runHybridContextSearch(engineSnapshot, searchQuery, {
                queryVector,
                minScore: EMBEDDING_PROFILES["neural-minilm-384"].searchMinScore,
              })
            );
          } else {
            if (cancelled) return;
            setSearchResult(runHybridContextSearch(engineSnapshot, searchQuery));
          }
        } catch (err) {
          if (cancelled) return;
          setSearchResult(null);
          setSearchError(
            err instanceof Error
              ? err.message
              : "Search query failed in Relate WASM."
          );
        }
      })();
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeEngineState, searchQuery]);

  const { nodes, edges } = useMemo(() => {
    if (!displayedBundle) return { nodes: [], edges: [] };
    return buildFlowGraph(
      displayedBundle,
      displayedTraps,
      searchResult ? null : activeTrap,
      selectedClauseId,
      searchResult
        ? {
            nodeIds: searchResult.highlightedNodeIds,
            edges: searchResult.highlightedEdges,
          }
        : null
    );
  }, [displayedBundle, displayedTraps, activeTrap, selectedClauseId, searchResult]);

  const conflictClauses = useMemo(() => {
    if (!activeTrap || !displayedBundle || activeTrap.involvedClauseIds.length < 2) {
      return [];
    }
    const seen = new Set<string>();
    return activeTrap.involvedClauseIds
      .filter((id) => {
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map(
        (id) =>
          displayedBundle.clauses.find((c) => c.id === id) ??
          baseBundle?.clauses.find((c) => c.id === id)
      )
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [activeTrap, displayedBundle, baseBundle]);

  const handleChangePrecedence = (docId: string, tier: number) => {
    if (!baseBundle) return;
    const updated = setDocumentPrecedence(baseBundle, docId, tier);
    setBaseBundle(updated);
    setMutations([]);
    if (customBundles.some((b) => b.id === updated.id)) {
      setCustomBundles((list) =>
        list.map((b) => (b.id === updated.id ? updated : b))
      );
      void saveCustomBundle(updated).then((res) => {
        if (!res.ok && res.error) setUploadError(res.error);
      });
    }
  };

  const deleteCurrentCustomBundle = () => {
    if (!bundleId || !customBundles.some((b) => b.id === bundleId)) return;
    userSelectedRef.current = true;
    const idToDelete = bundleId;
    const remaining = customBundles.filter((b) => b.id !== idToDelete);
    setCustomBundles(remaining);
    const fallback = remaining[remaining.length - 1] ?? null;
    setBundleId(fallback?.id ?? null);
    saveActiveBundleId(fallback?.id ?? null);
    setMutations([]);
    setActiveTrapId(null);
    setSelectedClauseId(null);
    setBaseBundle(fallback);
    setSearchQuery("");
    setSearchResult(null);
    void deleteCustomBundle(idToDelete).then((res) => {
      if (!res.ok && res.error) setUploadError(res.error);
    });
  };

  const selectTrap = (trap: Trap) => {
    setSearchQuery("");
    setSearchResult(null);
    setSearchError(null);
    setActiveTrapId(trap.id);
    setSelectedClauseId(trap.involvedClauseIds[0] ?? null);
    setMobilePane("inspector");
  };

  const downloadSeedCypher = () => {
    if (!displayedBundle) return;
    const script = bundleToCypherScript(displayedBundle);
    const blob = new Blob([script], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const safeSlug =
      (displayedBundle.id || "clausegraph")
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "") || "clausegraph";
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeSlug}-seed.cypher`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const switchBundle = (id: string) => {
    userSelectedRef.current = true;
    const custom = customBundles.find((b) => b.id === id);
    if (custom) {
      setBundleId(id);
      saveActiveBundleId(id);
      setMutations([]);
      setActiveTrapId(null);
      setSelectedClauseId(null);
      setBaseBundle(custom);
      setSearchQuery("");
      setSearchResult(null);
      setMobilePane("graph");
    }
  };

  const registerCustomBundle = (bundle: ContractBundle) => {
    userSelectedRef.current = true;
    setCustomBundles((prev) => [
      ...prev.filter((b) => b.id !== bundle.id),
      bundle,
    ]);
    setBundleId(bundle.id);
    saveActiveBundleId(bundle.id);
    setMutations([]);
    setActiveTrapId(null);
    setSelectedClauseId(null);
    setBaseBundle(bundle);
    setSearchQuery("");
    setSearchResult(null);
    setSamplesModalOpen(false);
    setMobilePane("graph");
    void saveCustomBundle(bundle).then((res) => {
      if (!res.ok && res.error) setUploadError(res.error);
    });
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || uploadInFlightRef.current) return;
    uploadInFlightRef.current = true;
    setUploading(true);
    setUploadError(null);
    try {
      const fileArray = Array.from(files);
      if (fileArray.length === 1 && /\.json$/i.test(fileArray[0].name)) {
        const text = await fileArray[0].text();
        const parsed = JSON.parse(text) as Partial<ContractBundle>;
        if (
          !parsed ||
          !Array.isArray(parsed.documents) ||
          !Array.isArray(parsed.clauses) ||
          !Array.isArray(parsed.definedTerms) ||
          !Array.isArray(parsed.citations) ||
          !Array.isArray(parsed.amendments) ||
          !Array.isArray(parsed.termUsages) ||
          !Array.isArray(parsed.missingSections)
        ) {
          throw new Error(
            "Invalid ClauseGraph JSON bundle: missing documents, clauses, or edge arrays."
          );
        }
        const id = parsed.id || `upload-${Date.now()}`;
        registerCustomBundle({
          ...(parsed as ContractBundle),
          id,
          name: parsed.name || fileArray[0].name,
          parties: parsed.parties ?? [],
          deadlines: parsed.deadlines ?? [],
        });
        return;
      }

      const rawInputs: RawDocumentInput[] = [];
      for (const file of fileArray) {
        if (/\.zip$/i.test(file.name)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          rawInputs.push(...(await extractZipDocuments(buf, file.name)));
        } else if (/\.pdf$/i.test(file.name)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const content = await extractPdfText(buf);
          rawInputs.push({ filename: file.name, content });
        } else if (/\.docx?$/i.test(file.name)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const content = await extractWordText(buf, file.name);
          rawInputs.push({ filename: file.name, content });
        } else if (/\.(?:md|markdown|txt)$/i.test(file.name)) {
          const content = await file.text();
          rawInputs.push({ filename: file.name, content });
        } else {
          throw new Error(
            `Unsupported file type for "${file.name}". Upload .docx, .zip, .pdf, .md, .txt, or .json files.`
          );
        }
      }

      const parsed = parseContractBundle(rawInputs);
      const baseDoc = [...parsed.documents].sort(
        (a, b) => a.precedence - b.precedence
      )[0];
      const smartName =
        rawInputs.length === 1
          ? baseDoc?.title || rawInputs[0].filename
          : `${baseDoc?.title || rawInputs[0].filename} (+${rawInputs.length - 1} docs)`;

      const customBundle: ContractBundle = {
        ...parsed,
        id: `upload-${Date.now()}`,
        name: smartName,
      };
      registerCustomBundle(customBundle);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to parse uploaded file";
      setUploadError(
        `${msg.replace(/\.+$/, "")}. Check your .docx, .zip, .pdf, .md, .txt, or .json input and retry.`
      );
    } finally {
      uploadInFlightRef.current = false;
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleLoadSamplePack = async (pack: SampleDocxPack) => {
    if (uploadInFlightRef.current) return;
    uploadInFlightRef.current = true;
    const controller = new AbortController();
    sampleLoadAbortRef.current = controller;
    setLoadingSampleId(pack.id);
    setUploadError(null);
    try {
      const res = await fetch(pack.zipHref, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      if (controller.signal.aborted) return;
      const rawInputs = await extractZipDocuments(buf, pack.zipFilename);
      if (controller.signal.aborted) return;
      const parsed = parseContractBundle(rawInputs);
      if (controller.signal.aborted) return;
      const sampleBundle: ContractBundle = {
        ...parsed,
        id: `sample-${pack.id}`,
        name: pack.name,
      };
      registerCustomBundle(sampleBundle);
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      const reason =
        err instanceof Error && err.message.trim()
          ? err.message.replace(/\.+$/, "")
          : "unexpected error";
      setUploadError(
        `Could not load sample "${pack.name}" (${reason}). Download the .zip and drop it into the workbench instead.`
      );
    } finally {
      if (sampleLoadAbortRef.current === controller) {
        sampleLoadAbortRef.current = null;
        uploadInFlightRef.current = false;
        setLoadingSampleId(null);
      }
    }
  };

  const toggleStrikeClause = (clauseId: string) => {
    setMutations((prev) => {
      const exists = prev.some(
        (m) => m.type === "strike_clause" && m.clauseId === clauseId
      );
      if (exists) {
        return prev.filter(
          (m) => !(m.type === "strike_clause" && m.clauseId === clauseId)
        );
      }
      return [...prev, { type: "strike_clause", clauseId }];
    });
  };

  const toggleRevertTerm = (termId: string) => {
    setMutations((prev) => {
      const exists = prev.some(
        (m) => m.type === "revert_term" && m.termId === termId
      );
      if (exists) {
        return prev.filter(
          (m) => !(m.type === "revert_term" && m.termId === termId)
        );
      }
      return [...prev, { type: "revert_term", termId }];
    });
  };

  const applyParamOverride = (
    clauseId: string,
    patch: { capAmount?: number | null; noticeDays?: number | null }
  ) => {
    setMutations((prev) => mergeParamOverride(prev, clauseId, patch));
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
  };

  useEffect(() => {
    return () => {
      sampleLoadAbortRef.current?.abort();
      if (memoCopyTimerRef.current !== null) {
        window.clearTimeout(memoCopyTimerRef.current);
      }
      if (redlineCopyTimerRef.current !== null) {
        window.clearTimeout(redlineCopyTimerRef.current);
      }
    };
  }, []);

  const copyRedlineMemo = async () => {
    if (!baseBundle) return;
    const simResult: SimulationResult =
      simulation ?? {
        baselineTraps,
        simulatedTraps: baselineTraps,
        resolvedTraps: [],
        newTraps: [],
        persistingTraps: baselineTraps,
        elapsedMs: 0,
        mutations: [],
        mutatedBundle: baseBundle,
      };
    const memo = generateRedlineMemo(baseBundle, simResult);
    await copyText(memo);
    setCopiedMemo(true);
    if (memoCopyTimerRef.current !== null) {
      window.clearTimeout(memoCopyTimerRef.current);
    }
    memoCopyTimerRef.current = window.setTimeout(() => {
      memoCopyTimerRef.current = null;
      setCopiedMemo(false);
    }, 2000);
  };

  const currentAdvisoryKey = useMemo(() => {
    if (!activeTrap || !displayedBundle) return null;
    const precSig = displayedBundle.documents
      .map((d) => `${d.id}:${d.precedence}`)
      .join(",");
    return [
      displayedBundle.id,
      displayedBundle.embeddingProfile ?? "deterministic-64",
      activeTrap.id,
      activeTrap.summary,
      aiSettings.kind,
      aiSettings.model.trim(),
      aiSettings.baseUrl.trim(),
      precSig,
      JSON.stringify(mutations),
    ].join("::");
  }, [activeTrap, displayedBundle, aiSettings, mutations]);

  useEffect(() => {
    setAdvisoryError(null);
    return () => {
      advisoryAbortRef.current?.abort();
      advisoryAbortRef.current = null;
      setAdvisoryLoadingKey(null);
    };
  }, [currentAdvisoryKey]);

  const handleSaveAiSettings = (next: StoredAiSettings) => {
    if (
      !next.enabled ||
      next.kind !== aiSettings.kind ||
      next.baseUrl !== aiSettings.baseUrl ||
      next.model !== aiSettings.model
    ) {
      advisoryAbortRef.current?.abort();
      advisoryAbortRef.current = null;
      setAdvisoryLoadingKey(null);
    }
    setAiSettings(next);
    const res = saveAiSettings(next);
    if (!res.ok && res.error) {
      setUploadError(res.error);
    }
  };

  const handleGenerateAdvisory = async () => {
    if (!activeTrap || !displayedBundle || !currentAdvisoryKey) return;
    if (!isAiAdvisoryReady(aiSettings)) {
      setAiSettingsOpen(true);
      return;
    }

    advisoryAbortRef.current?.abort();
    const controller = new AbortController();
    advisoryAbortRef.current = controller;
    const keySnapshot = currentAdvisoryKey;
    setAdvisoryLoadingKey(keySnapshot);
    setAdvisoryError(null);

    try {
      const result = await generateTrapAdvisory(
        activeTrap,
        displayedBundle,
        aiSettings,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      setAdvisoryCache((prev) => ({ ...prev, [keySnapshot]: result }));
    } catch (err) {
      if (controller.signal.aborted) return;
      setAdvisoryError(
        err instanceof Error ? err.message : "Failed to generate AI advisory."
      );
    } finally {
      if (advisoryAbortRef.current === controller) {
        advisoryAbortRef.current = null;
      }
      setAdvisoryLoadingKey((curr) => (curr === keySnapshot ? null : curr));
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const next =
        e.key === "Home"
          ? "inspect"
          : e.key === "End"
            ? "advisory"
            : inspectorTab === "inspect"
              ? "advisory"
              : "inspect";
      setInspectorTab(next);
      (next === "inspect" ? inspectTabRef.current : advisoryTabRef.current)?.focus();
    }
  };

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    if (node.type === "clauseNode") {
      setSelectedClauseId(node.id);
      setMobilePane("inspector");
    }
  }, []);

  if (wasmError) {
    return (
      <div className="h-screen flex items-center justify-center p-8 bg-[#F6F8FA]">
        <div className="max-w-md rounded-xl border border-[#FECACA] bg-white p-6 shadow-sm">
          <h1 className="text-[16px] font-semibold text-[#B91C1C]">
            Relate WASM initialization failed
          </h1>
          <p className="mt-2 text-[14px] text-[#475569] font-mono-code">
            {wasmError}
          </p>
        </div>
      </div>
    );
  }

  const workspaceSearch = (
    <div
      className={`relative flex items-center min-w-0 ${
        isXl ? "w-[215px]" : "flex-1"
      }`}
    >
      <Search
        className="w-3.5 h-3.5 text-[#475569] absolute left-2.5 pointer-events-none"
        aria-hidden="true"
      />
      <input
        name="hybridSearch"
        type="text"
        role="searchbox"
        autoComplete="off"
        spellCheck={false}
        aria-label="Hybrid Context Search across clauses"
        placeholder="Search clauses…"
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        className="w-full pl-8 pr-7 py-1.5 text-[13px] rounded-md border border-[#CBD5E1] bg-white xl:bg-[#F6F8FA] text-[#0F172A] placeholder:text-[#475569] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:bg-white focus-visible:border-[#1D4ED8]"
      />
      {searchQuery && (
        <button
          type="button"
          onClick={() => setSearchQuery("")}
          aria-label="Clear search"
          className="absolute right-2 p-0.5 rounded text-[#475569] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  const workspaceEmbeddingToggle = (
    <div
      role="group"
      aria-label="Embedding profile for clause vector index"
      className="inline-flex items-center rounded-md border border-[#CBD5E1] bg-white xl:bg-[#F6F8FA] p-0.5 shrink-0"
    >
      <button
        type="button"
        onClick={() => {
          setNeuralState({ loading: false, error: null });
          chooseEmbeddingProfile("deterministic-64");
        }}
        aria-pressed={activeEngineState?.profile !== "neural-minilm-384"}
        title="Instant deterministic 64-dim legal-concept embeddings (zero downloads)"
        className={`px-2 py-1 text-[13px] font-medium rounded transition-[color,background-color] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 ${
          embeddingProfile === "deterministic-64"
            ? "bg-[#1D4ED8] text-white shadow-2xs"
            : "text-[#475569] hover:text-[#0F172A]"
        }`}
      >
        64d
      </button>
      <button
        type="button"
        onClick={() => {
          setNeuralState((prev) => ({ ...prev, error: null }));
          chooseEmbeddingProfile("neural-minilm-384");
        }}
        aria-pressed={activeEngineState?.profile === "neural-minilm-384"}
        aria-busy={neuralState.loading}
        aria-label="Local Neural 384-dim Embedding Profile"
        title="Local neural 384-dim MiniLM embeddings via in-browser ONNX (~23 MB cached)"
        className={`inline-flex items-center gap-1 px-2 py-1 text-[13px] font-medium rounded transition-[color,background-color] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 ${
          embeddingProfile === "neural-minilm-384"
            ? "bg-[#1D4ED8] text-white shadow-2xs"
            : "text-[#475569] hover:text-[#0F172A]"
        }`}
      >
        <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
        {neuralState.loading ? (
          <span className="tabular-nums">
            MiniLM{" "}
            <span className="hidden xl:inline">
              {neuralState.progress ?? "…"}%
            </span>
          </span>
        ) : (
          <span>
            384d<span className="hidden xl:inline"> neural</span>
          </span>
        )}
      </button>
    </div>
  );

  const workspaceSamplesButton = (
    <button
      ref={samplesButtonRef}
      type="button"
      onClick={() => {
        setUploadError(null);
        setSamplesModalOpen(true);
      }}
      aria-label="Load or download sample Word packs"
      title="Load or download sample Word (.docx) packs"
      className="inline-flex items-center gap-1.5 text-[13px] font-medium px-2 sm:px-2.5 py-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#EFF3F8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer shrink-0"
    >
      <FolderDown className="w-3.5 h-3.5 text-[#475569]" aria-hidden="true" />
      <span className="hidden sm:inline">Samples</span>
    </button>
  );

  return (
    <div
      className="h-screen flex flex-col bg-[#F6F8FA] text-[#0F172A] overflow-hidden relative"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
          setIsDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      {isDragging && (
        <div className="absolute inset-0 z-50 bg-[#0F172A]/50 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none">
          <div className="rounded-xl border-2 border-dashed border-[#60A5FA] bg-white px-8 py-6 text-center shadow-lg">
            <Upload className="w-7 h-7 mx-auto text-[#1D4ED8]" aria-hidden="true" />
            <div className="mt-2 text-[16px] font-semibold text-[#0F172A]">
              Drop documents to analyze locally
            </div>
            <p className="mt-1 text-[13px] text-[#475569]">
              Supports .docx, .zip, .pdf, .md, .txt, and ClauseGraph .json bundles
            </p>
          </div>
        </div>
      )}

      <a
        href="#main-graph"
        onClick={() => setMobilePane("graph")}
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-1.5 focus:rounded-md focus:bg-[#1D4ED8] focus:text-white focus:text-[13px] focus:font-semibold"
      >
        Skip to workspace
      </a>

      <input
        ref={fileInputRef}
        name="contractFiles"
        aria-label="Upload contract documents"
        type="file"
        multiple
        accept=".md,.txt,.pdf,.docx,.doc,.json,.zip"
        className="hidden"
        onChange={(e) => handleUploadFiles(e.target.files)}
      />

      {/* Single-line architectural top bar */}
      <header className="h-14 px-3 sm:px-4 xl:px-5 border-b border-[#DCE3EC] bg-white flex items-center justify-between gap-2 xl:gap-3 shrink-0">
        <div className="flex items-center gap-2 xl:gap-2.5 min-w-0 flex-1">
          <div className="flex items-center gap-2 shrink-0">
            <div
              className={`w-8 h-8 rounded-lg bg-[#0F172A] text-white items-center justify-center ${
                baseBundle ? "hidden sm:flex" : "flex"
              }`}
            >
              <Scale className="w-4 h-4" aria-hidden="true" />
            </div>
            <h1
              translate="no"
              className="text-[18px] xl:text-[19px] font-bold tracking-[-0.03em] text-[#0F172A]"
            >
              ClauseGraph
            </h1>
          </div>

          {(baseBundle || (customBundles.length > 0 && Boolean(bundleId))) && (
            <div className="h-5 w-px bg-[#DCE3EC] hidden sm:block" />
          )}

          {customBundles.length > 0 && bundleId && (
            <>
              <CustomSelect
                name="contractBundle"
                ariaLabel="Select uploaded contract bundle"
                value={bundleId}
                options={customBundles.map((b) => ({
                  value: b.id,
                  label: b.name,
                  hint: `${b.documents.length}d`,
                }))}
                onChange={switchBundle}
                className="flex-1 min-w-[84px] max-w-[148px] sm:flex-none sm:max-w-[185px] xl:max-w-[215px]"
                buttonClassName="w-full bg-[#F6F8FA] px-2 xl:px-2.5 py-1.5"
                menuClassName="min-w-[240px] max-w-[min(360px,calc(100vw-2rem))]"
              />

              <button
                type="button"
                onClick={deleteCurrentCustomBundle}
                aria-label="Remove uploaded bundle"
                title="Remove uploaded bundle"
                className="p-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#475569] hover:text-[#B91C1C] hover:border-[#FECACA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </>
          )}

          {baseBundle && (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || Boolean(loadingSampleId)}
                aria-busy={uploading}
                aria-label={uploading ? "Parsing documents" : "Upload contracts"}
                title="Upload additional contract files"
                className="inline-flex items-center gap-1.5 text-[13px] font-medium px-2.5 xl:px-3 py-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#EFF3F8] disabled:opacity-60 disabled:cursor-not-allowed smooth-interactive cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
              >
                <Upload className="w-3.5 h-3.5 text-[#475569]" aria-hidden="true" />
                <span className="hidden sm:inline">
                  {uploading ? "Parsing…" : "Upload"}
                </span>
              </button>

              {isXl && (
                <>
                  {workspaceSamplesButton}
                  {workspaceSearch}
                  {workspaceEmbeddingToggle}
                </>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0" aria-live="polite">
          {displayedBundle ? (
            <>
              {simulation ? (
                <div className="hidden sm:flex items-center gap-2 text-[13px] tabular-nums">
                  <span className="font-semibold text-[#15803D]">
                    -{simulation.resolvedTraps.length} resolved
                  </span>
                  {simulation.newTraps.length > 0 && (
                    <span className="font-semibold text-[#B91C1C]">
                      +{simulation.newTraps.length} new
                    </span>
                  )}
                  <span className="hidden xl:inline text-[#475569]">
                    {simulation.elapsedMs}ms
                  </span>
                  <button
                    type="button"
                    onClick={() => setMutations([])}
                    aria-label="Reset simulation"
                    title="Reset simulation"
                    className="p-1 rounded text-[#475569] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <span className="hidden sm:inline text-[13px] font-semibold text-[#B91C1C] tabular-nums">
                  {displayedTraps.length} trap
                  {displayedTraps.length === 1 ? "" : "s"} found
                </span>
              )}

              <button
                type="button"
                onClick={copyRedlineMemo}
                aria-label={copiedMemo ? "Copied redline memo" : "Export redline memo"}
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold px-2.5 sm:px-3 py-1.5 rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 focus-visible:ring-offset-1 smooth-interactive cursor-pointer shrink-0 whitespace-nowrap"
              >
                {copiedMemo ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Copied memo</span>
                    <span className="sm:hidden">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      Export<span className="hidden xl:inline"> redline</span>
                      <span className="hidden sm:inline"> memo</span>
                    </span>
                  </>
                )}
              </button>
            </>
          ) : (
            <span className="text-[13px] text-[#475569]">
              {wasmReady ? "Local WASM ready" : "Initializing engine…"}
            </span>
          )}
        </div>
      </header>

      {baseBundle && !isXl && (
        <div
          aria-label="Workspace tools"
          className="px-3 sm:px-4 py-2 border-b border-[#DCE3EC] bg-[#F6F8FA] flex items-center gap-2 shrink-0"
        >
          {workspaceSearch}
          {workspaceEmbeddingToggle}
          {workspaceSamplesButton}
        </div>
      )}

      {displayedBundle && (
        <nav
          aria-label="Workspace panes"
          className="lg:hidden px-3 py-2 border-b border-[#DCE3EC] bg-white shrink-0"
        >
          <div className="grid grid-cols-3 rounded-md border border-[#CBD5E1] bg-[#F6F8FA] p-0.5">
            <button
              type="button"
              aria-pressed={mobilePane === "traps"}
              onClick={() => setMobilePane("traps")}
              className={`py-1.5 px-2 text-[13px] font-medium rounded transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer tabular-nums ${
                mobilePane === "traps"
                  ? "bg-[#1D4ED8] text-white shadow-2xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              Traps ({displayedTraps.length})
            </button>
            <button
              type="button"
              aria-pressed={mobilePane === "graph"}
              onClick={() => setMobilePane("graph")}
              className={`py-1.5 px-2 text-[13px] font-medium rounded transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer ${
                mobilePane === "graph"
                  ? "bg-[#1D4ED8] text-white shadow-2xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              Graph
            </button>
            <button
              type="button"
              aria-pressed={mobilePane === "inspector"}
              onClick={() => setMobilePane("inspector")}
              className={`py-1.5 px-2 text-[13px] font-medium rounded transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer ${
                mobilePane === "inspector"
                  ? "bg-[#1D4ED8] text-white shadow-2xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              Inspector
            </button>
          </div>
        </nav>
      )}

      {neuralState.loading && (
        <div
          role="status"
          aria-live="polite"
          className="px-5 py-2 bg-[#EFF6FF] border-b border-[#BFDBFE] text-[13px] text-[#1E40AF] flex items-center justify-between"
        >
          <span>
            Preparing 384-dim neural Embedding Profile and indexing clauses…
            {typeof neuralState.progress === "number" && (
              <span aria-hidden="true" className="tabular-nums">
                {" "}
                ({neuralState.progress}%)
              </span>
            )}
          </span>
        </div>
      )}

      {neuralState.error && (
        <div
          role="alert"
          aria-live="polite"
          className="px-5 py-2.5 bg-[#FFFBEB] border-b border-[#FDE68A] text-[13px] text-[#B45309] flex items-center justify-between gap-3"
        >
          <span>
            Local neural embeddings unavailable ({neuralState.error}). Continuing
            with deterministic 64-dim index.
          </span>
          <button
            type="button"
            onClick={() => setNeuralState({ loading: false, error: null })}
            aria-label="Dismiss neural embedder notice"
            className="p-1 rounded text-[#92400E] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {uploadError && !samplesModalOpen && (
        <div
          role="alert"
          aria-live="polite"
          className="px-5 py-2.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[13px] text-[#B91C1C] flex items-center justify-between"
        >
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Dismiss error"
            className="p-1 rounded text-[#991B1B] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 3-pane workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Left rail: Trap inbox + Precedence hierarchy */}
        {displayedBundle && (
          <aside
            id="pane-traps"
            aria-labelledby="pane-traps-heading"
            className={`${
              mobilePane === "traps" ? "flex" : "hidden"
            } lg:flex w-full lg:w-[280px] xl:w-[332px] lg:border-r border-[#DCE3EC] bg-white flex-col min-h-0 shrink-0`}
          >
            <div className="px-4 py-3 border-b border-[#DCE3EC] flex items-baseline justify-between">
              <h2
                id="pane-traps-heading"
                className="text-[16px] font-semibold text-[#0F172A] tabular-nums"
              >
                Trap inbox ({displayedTraps.length})
              </h2>
              {activeTrap && (
                <button
                  type="button"
                  onClick={() => setActiveTrapId(null)}
                  className="text-[13px] font-medium text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded smooth-interactive cursor-pointer"
                >
                  Show all
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[#EFF3F8]">
              {wasmReady && displayedTraps.length === 0 && (
                <div className="p-5 space-y-1.5">
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-[#15803D]">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    No traps detected
                  </div>
                  <p className="text-[13px] text-[#475569] leading-relaxed">
                    Select any clause in the graph to read its text, or upload two
                    or more related documents to check for cross-document
                    contradictions.
                  </p>
                </div>
              )}

              {simulation &&
                simulation.newTraps.map((trap) => (
                  <TrapRow
                    key={trap.id}
                    trap={trap}
                    active={activeTrapId === trap.id}
                    statusTag="New from redline"
                    onClick={() => selectTrap(trap)}
                  />
                ))}

              {displayedTraps
                .filter(
                  (t) => !simulation?.newTraps.some((nt) => nt.id === t.id)
                )
                .map((trap) => (
                  <TrapRow
                    key={trap.id}
                    trap={trap}
                    active={activeTrapId === trap.id}
                    onClick={() => selectTrap(trap)}
                  />
                ))}

              {simulation && simulation.resolvedTraps.length > 0 && (
                <div className="px-4 py-3 bg-[#F0FDF4]/60 space-y-2">
                  <div className="text-[13px] font-semibold text-[#15803D] tabular-nums">
                    Resolved ({simulation.resolvedTraps.length})
                  </div>
                  {simulation.resolvedTraps.map((trap) => (
                    <div
                      key={trap.id}
                      className="flex items-center gap-2 text-[13px] text-[#15803D]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="line-through">{trap.title}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-[#DCE3EC] px-4 py-3 bg-[#F6F8FA] shrink-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-[#0F172A]">
                  Precedence hierarchy
                </h3>
                <button
                  type="button"
                  onClick={downloadSeedCypher}
                  className="inline-flex items-center gap-1 text-[13px] font-medium text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  seed.cypher
                </button>
              </div>
              <div className="space-y-1.5">
                {[...displayedBundle.documents]
                  .sort((a, b) => a.precedence - b.precedence)
                  .map((doc) => {
                    const count = displayedBundle.clauses.filter(
                      (c) => c.docId === doc.id
                    ).length;
                    return (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-2 text-[13px]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <CustomSelect
                            ariaLabel={`Precedence tier for ${doc.id}`}
                            value={String(doc.precedence)}
                            options={PRECEDENCE_TIER_OPTIONS}
                            onChange={(val) =>
                              handleChangePrecedence(doc.id, Number(val))
                            }
                            placement="top"
                            buttonClassName="font-mono-code font-semibold px-1.5 py-0.5 tabular-nums min-w-[48px]"
                            menuClassName="min-w-[185px]"
                          />
                          <span className="font-medium text-[#0F172A] truncate">
                            {doc.id}
                          </span>
                        </div>
                        <span className="text-[#475569] shrink-0 tabular-nums">
                          {count} clause{count === 1 ? "" : "s"}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          </aside>
        )}

        {/* Center canvas: Empty-first Sample Packs stage OR interactive React Flow graph */}
        <main
          id="main-graph"
          tabIndex={-1}
          className={`${
            !displayedBundle || mobilePane === "graph" ? "flex" : "hidden"
          } lg:flex @container flex-1 flex-col relative min-w-0 min-h-0 bg-[#F6F8FA] focus:outline-none`}
        >
          {!displayedBundle ? (
            <div className="flex-1 overflow-y-auto overscroll-contain flex px-5 py-6 sm:px-8 sm:py-7">
              <div className="w-full max-w-4xl space-y-6 my-auto mx-auto">
                <div className="space-y-3">
                  <h2 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.03em] leading-tight text-[#0F172A] text-balance">
                    Upload a contract set to detect hidden traps
                  </h2>
                  <p className="text-[14px] text-[#475569] leading-relaxed max-w-[60ch]">
                    Drop two or more related agreements (.docx, .zip, .pdf, .md,
                    or .txt) to map cross-document term overrides, precedence
                    clashes, and dangling citations locally in your browser.
                  </p>
                  <div className="pt-1 flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading || Boolean(loadingSampleId)}
                      aria-busy={uploading}
                      className="inline-flex items-center gap-2 text-[14px] font-semibold px-4 py-2.5 rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 focus-visible:ring-offset-2 smooth-interactive cursor-pointer"
                    >
                      <Upload className="w-4 h-4" aria-hidden="true" />
                      {uploading ? "Parsing documents…" : "Upload contracts"}
                    </button>
                    <span className="text-[13px] text-[#475569]">
                      Or load a sample Word pack below in one click, or download
                      its .zip to test drag-and-drop.
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <h2 className="text-[16px] font-semibold text-[#0F172A]">
                    Sample Word packs to test from scratch
                  </h2>
                  <SamplePacksList
                    onLoadPack={(pack) => void handleLoadSamplePack(pack)}
                    loadingPackId={loadingSampleId}
                    disabled={uploading}
                  />
                </div>

                <div className="border-t border-[#DCE3EC] pt-5 space-y-2.5">
                  <h2 className="text-[16px] font-semibold text-[#0F172A]">
                    How it works
                  </h2>
                  <ol className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-[14px] text-[#475569] leading-relaxed">
                    <li>
                      <span className="font-semibold text-[#0F172A]">1.</span>{" "}
                      Download a sample Word (.docx) pack or pick your own
                      agreements.
                    </li>
                    <li>
                      <span className="font-semibold text-[#0F172A]">2.</span>{" "}
                      Drop the files into the workspace to build the Relate
                      graph locally in WebAssembly.
                    </li>
                    <li>
                      <span className="font-semibold text-[#0F172A]">3.</span>{" "}
                      Inspect Cypher Trap proofs, test What-If redlines, or
                      request an optional AI advisory.
                    </li>
                  </ol>
                </div>
              </div>
            </div>
          ) : (
            <>
              {searchError ? (
                <div
                  role="alert"
                  aria-live="polite"
                  className="border-b border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[13px] text-[#B91C1C] shrink-0"
                >
                  <span>Search error: {searchError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchError(null);
                    }}
                    aria-label="Dismiss search error"
                    className="p-1 rounded text-[#991B1B] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40 smooth-interactive cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ) : searchResult ? (
                <div className="border-b border-[#BFDBFE] bg-white px-4 py-2.5 space-y-2 shrink-0">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-[13px] text-[#0F172A] tabular-nums">
                      <span className="font-semibold text-[#1D4ED8]">
                        Hybrid context search
                      </span>{" "}
                      · {searchResult.hits.length} match
                      {searchResult.hits.length === 1 ? "" : "es"} + 1-hop
                      neighbors ({searchResult.elapsedMs}ms)
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setCypherOpen(true)}
                        className="text-[13px] font-medium px-2.5 py-1 rounded-md bg-[#0F172A] text-white hover:bg-[#1E293B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 smooth-interactive cursor-pointer"
                      >
                        Inspect vector Cypher
                      </button>
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        aria-label="Clear search focus"
                        className="p-1 rounded text-[#475569] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  {searchResult.hits.length > 0 ? (
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      {searchResult.hits.map((hit) => (
                        <button
                          key={hit.clauseId}
                          type="button"
                          onClick={() => {
                            setSelectedClauseId(hit.clauseId);
                            setMobilePane("inspector");
                          }}
                          className="text-[13px] text-left rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
                        >
                          <span className="font-mono-code font-semibold text-[#1D4ED8] tabular-nums">
                            {Math.round(hit.score * 100)}%
                          </span>{" "}
                          <span className="font-mono-code text-[#0F172A]">
                            {hit.clauseId}
                          </span>{" "}
                          <span className="text-[#475569]">{hit.title}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[13px] text-[#475569]">
                      No clauses matched above threshold. Try terms like
                      liability, breach, arbitration, or indemnity.
                    </p>
                  )}
                </div>
              ) : activeTrap ? (
                <div className="border-b border-[#DCE3EC] bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0 flex-1 basis-[220px]">
                    <div className="flex items-baseline gap-2.5">
                      <span
                        className={`text-[13px] font-semibold shrink-0 ${
                          activeTrap.severity === "CRITICAL"
                            ? "text-[#B91C1C]"
                            : activeTrap.severity === "HIGH"
                              ? "text-[#B45309]"
                              : "text-[#1D4ED8]"
                        }`}
                      >
                        {activeTrap.severity === "CRITICAL"
                          ? "Critical"
                          : activeTrap.severity === "HIGH"
                            ? "High"
                            : "Medium"}
                      </span>
                      <span className="text-[14px] font-semibold text-[#0F172A] truncate">
                        {activeTrap.title}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[13px] text-[#475569] leading-snug line-clamp-2">
                      {activeTrap.summary}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setInspectorTab("advisory");
                        setMobilePane("inspector");
                      }}
                      className="text-[13px] font-medium px-2.5 py-1 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#EFF3F8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer"
                    >
                      AI advisory
                    </button>
                    <button
                      type="button"
                      onClick={() => setCypherOpen(true)}
                      className="text-[13px] font-medium px-2.5 py-1 rounded-md bg-[#0F172A] text-white hover:bg-[#1E293B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 smooth-interactive cursor-pointer"
                    >
                      Inspect Cypher
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTrapId(null)}
                      aria-label="Clear trap focus"
                      title="Clear focus"
                      className="p-1 rounded text-[#475569] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="flex-1 min-h-0 relative">
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={NODE_TYPES}
                  onNodeClick={onNodeClick}
                  fitView
                  fitViewOptions={{ padding: 0.22 }}
                  minZoom={0.35}
                  maxZoom={1.5}
                >
                  <Background color="#CBD5E1" gap={24} size={1} />
                  <Controls />
                  <MiniMap
                    pannable
                    zoomable
                    nodeColor={(n) =>
                      n.type === "tierHeader"
                        ? "#CBD5E1"
                        : n.type === "missingNode"
                          ? "#DC2626"
                          : n.type === "termNode"
                            ? "#B45309"
                            : "#0F172A"
                    }
                    nodeStrokeWidth={2}
                    maskColor="rgba(246, 248, 250, 0.72)"
                    className="!hidden sm:!block !border !border-[#DCE3EC] !rounded-lg !bg-white"
                  />
                </ReactFlow>
              </div>
            </>
          )}
        </main>

        {/* Right inspector: Tabbed between deterministic Clause/Simulation Inspect & AI Advisory */}
        {displayedBundle && (
          <aside
            id="pane-inspector"
            aria-labelledby="pane-inspector-heading"
            className={`${
              mobilePane === "inspector" ? "flex" : "hidden"
            } lg:flex w-full lg:w-[308px] xl:w-[356px] lg:border-l border-[#DCE3EC] bg-white flex-col min-h-0 shrink-0`}
          >
            <div className="px-4 py-3 border-b border-[#DCE3EC] flex items-baseline justify-between">
              <h2
                id="pane-inspector-heading"
                className="text-[16px] font-semibold text-[#0F172A]"
              >
                Clause inspector
              </h2>
              {mutations.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMutations([])}
                  className="text-[13px] font-medium text-[#B91C1C] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40 rounded smooth-interactive cursor-pointer tabular-nums"
                >
                  Reset {mutations.length} edit{mutations.length > 1 ? "s" : ""}
                </button>
              )}
            </div>

            {!searchResult && activeTrap && currentAdvisoryKey && (
              <div className="px-4 py-2 border-b border-[#DCE3EC] bg-[#F6F8FA] shrink-0">
                <div
                  role="tablist"
                  aria-label="Trap inspection views"
                  className="inline-flex w-full rounded-md border border-[#CBD5E1] bg-white p-0.5"
                >
                  <button
                    ref={inspectTabRef}
                    id="tab-inspect"
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === "inspect"}
                    aria-controls="panel-inspect"
                    tabIndex={inspectorTab === "inspect" ? 0 : -1}
                    onClick={() => setInspectorTab("inspect")}
                    onKeyDown={handleTabKeyDown}
                    className={`flex-1 py-1.5 px-3 text-[13px] font-medium rounded transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer ${
                      inspectorTab === "inspect"
                        ? "bg-[#0F172A] text-white"
                        : "text-[#475569] hover:text-[#0F172A]"
                    }`}
                  >
                    Inspect
                  </button>
                  <button
                    ref={advisoryTabRef}
                    id="tab-advisory"
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === "advisory"}
                    aria-controls="panel-advisory"
                    tabIndex={inspectorTab === "advisory" ? 0 : -1}
                    onClick={() => setInspectorTab("advisory")}
                    onKeyDown={handleTabKeyDown}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-[13px] font-medium rounded transition-[color,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer ${
                      inspectorTab === "advisory"
                        ? "bg-[#1D4ED8] text-white"
                        : "text-[#475569] hover:text-[#0F172A]"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    AI advisory
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
              {!searchResult && activeTrap && currentAdvisoryKey && (
              <div
                id="panel-advisory"
                role="tabpanel"
                aria-labelledby="tab-advisory"
                tabIndex={inspectorTab === "advisory" ? 0 : -1}
                hidden={inspectorTab !== "advisory"}
                className="space-y-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded"
              >
                <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-[#DCE3EC]">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      {activeTrap.title}
                    </h3>
                    <p className="mt-0.5 text-[13px] text-[#475569]">
                      Grounded draft derived strictly from graph-proven Clauses.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAiSettingsOpen(true)}
                    className="text-[13px] font-medium text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded cursor-pointer shrink-0"
                  >
                    {isAiAdvisoryReady(aiSettings) ? "Settings" : "Configure"}
                  </button>
                </div>

                {!isAiAdvisoryReady(aiSettings) ? (
                  <div className="space-y-3">
                    <p className="text-[14px] text-[#475569] leading-relaxed max-w-[60ch]">
                      Connect Local Ollama for offline drafting or enter your
                      own HTTPS API key to summarize this Trap’s impact and
                      propose redline wording.
                    </p>
                    <button
                      type="button"
                      onClick={() => setAiSettingsOpen(true)}
                      className="w-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold px-3.5 py-2 rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 smooth-interactive cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" aria-hidden="true" />
                      Configure AI provider
                    </button>
                  </div>
                ) : (
                  (() => {
                    const advisory = advisoryCache[currentAdvisoryKey];
                    const isGenerating =
                      advisoryLoadingKey === currentAdvisoryKey;
                    const groundedIds = getGroundedClauseIds(
                      activeTrap,
                      displayedBundle
                    );
                    const isLocal = isLocalProviderUrl(aiSettings.baseUrl);
                    const host =
                      getProviderHostname(aiSettings.baseUrl) ?? "provider";

                    return (
                      <div className="space-y-4">
                        <div className="space-y-0.5 text-[13px] tabular-nums">
                          <div
                            className="font-mono-code font-medium text-[#0F172A] truncate"
                            title={aiSettings.model}
                          >
                            {aiSettings.model}
                          </div>
                          <div
                            className={
                              isLocal
                                ? "text-[#15803D]"
                                : "text-[#92400E] break-words"
                            }
                            title={
                              isLocal
                                ? `Running locally on ${host} (${groundedIds.join(", ")})`
                                : `Sends only ${groundedIds.join(", ")} to ${host}`
                            }
                          >
                            {isLocal
                              ? `Local only on ${host}`
                              : `Sends ${groundedIds.length} clause${
                                  groundedIds.length === 1 ? "" : "s"
                                } to ${host}`}
                          </div>
                        </div>

                        {isGenerating ? (
                          <div className="flex items-center justify-between gap-3 py-1">
                            <span className="text-[13px] font-medium text-[#1D4ED8]">
                              Generating grounded advisory…
                            </span>
                            <button
                              type="button"
                              onClick={() => advisoryAbortRef.current?.abort()}
                              className="text-[13px] font-medium px-3 py-1 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F6F8FA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleGenerateAdvisory()}
                            className="w-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold px-3.5 py-2 rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 smooth-interactive cursor-pointer"
                          >
                            <Sparkles className="w-4 h-4" aria-hidden="true" />
                            {advisory
                              ? "Regenerate AI advisory"
                              : "Generate AI advisory"}
                          </button>
                        )}

                        {advisoryError && (
                          <div
                            role="alert"
                            aria-live="polite"
                            className="border-l-2 border-[#DC2626] bg-[#FEF2F2] pl-3 pr-2 py-2 text-[13px] text-[#B91C1C]"
                          >
                            {advisoryError}
                          </div>
                        )}

                        {advisory && (
                          <div className="space-y-4 pt-2 border-t border-[#DCE3EC]">
                            <div className="text-[13px] text-[#475569]">
                              Grounded in{" "}
                              <span className="font-mono-code text-[#0F172A]">
                                {advisory.groundedClauseIds.join(", ") ||
                                  activeTrap.id}
                              </span>{" "}
                              · Not legal advice
                            </div>

                            <div className="space-y-1">
                              <h4 className="text-[13px] font-semibold text-[#0F172A]">
                                Plain-English risk
                              </h4>
                              <p className="text-[14px] text-[#334155] leading-relaxed">
                                {advisory.plainEnglishRisk}
                              </p>
                            </div>

                            <div className="pt-3 border-t border-[#EFF3F8] space-y-1">
                              <h4 className="text-[13px] font-semibold text-[#0F172A]">
                                Negotiation talking point
                              </h4>
                              <p className="text-[14px] text-[#334155] leading-relaxed">
                                {advisory.negotiationTalkingPoint}
                              </p>
                            </div>

                            <div className="pt-3 border-t border-[#EFF3F8] space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <h4 className="text-[13px] font-semibold text-[#0F172A]">
                                  Suggested redline wording
                                </h4>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const keySnapshot = currentAdvisoryKey;
                                    void copyText(
                                      advisory.suggestedRedline
                                    ).then(() => {
                                      setCopiedRedlineKey(keySnapshot);
                                      if (redlineCopyTimerRef.current !== null) {
                                        window.clearTimeout(
                                          redlineCopyTimerRef.current
                                        );
                                      }
                                      redlineCopyTimerRef.current =
                                        window.setTimeout(() => {
                                          redlineCopyTimerRef.current = null;
                                          setCopiedRedlineKey((curr) =>
                                            curr === keySnapshot ? null : curr
                                          );
                                        }, 1800);
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 text-[13px] font-medium text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded cursor-pointer"
                                >
                                  {copiedRedlineKey === currentAdvisoryKey ? (
                                    <>
                                      <Check
                                        className="w-3.5 h-3.5"
                                        aria-hidden="true"
                                      />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy
                                        className="w-3.5 h-3.5"
                                        aria-hidden="true"
                                      />
                                      Copy
                                    </>
                                  )}
                                </button>
                              </div>
                              <p className="rounded-md bg-[#F6F8FA] p-3 font-mono-code text-[13px] text-[#0F172A] whitespace-pre-line leading-relaxed">
                                {advisory.suggestedRedline}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()
                )}
              </div>
              )}

              <div
                id="panel-inspect"
                role={
                  !searchResult && activeTrap && currentAdvisoryKey
                    ? "tabpanel"
                    : undefined
                }
                aria-labelledby={
                  !searchResult && activeTrap && currentAdvisoryKey
                    ? "tab-inspect"
                    : undefined
                }
                tabIndex={
                  !searchResult && activeTrap && currentAdvisoryKey
                    ? inspectorTab === "inspect"
                      ? 0
                      : -1
                    : undefined
                }
                hidden={Boolean(
                  !searchResult &&
                    activeTrap &&
                    currentAdvisoryKey &&
                    inspectorTab !== "inspect"
                )}
                className="space-y-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded"
              >
                {/* Conflict Comparison when active Trap spans 2+ clauses */}
                {!searchResult && conflictClauses.length >= 2 && activeTrap && (
                  <div className="pb-4 border-b border-[#DCE3EC] space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-[13px] font-semibold text-[#0F172A] tabular-nums">
                        Conflict comparison ({conflictClauses.length} clauses)
                      </h3>
                      <span className="text-[13px] text-[#475569]">
                        Select to edit
                      </span>
                    </div>
                    <div
                      role="group"
                      aria-label="Conflicting clauses"
                      className="inline-flex w-full rounded-md border border-[#CBD5E1] bg-[#F6F8FA] p-0.5"
                    >
                      {conflictClauses.map((c) => {
                        const isCurrent = selectedClause?.id === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            aria-pressed={isCurrent}
                            onClick={() => setSelectedClauseId(c.id)}
                            className={`flex-1 py-1 px-2 text-[13px] font-mono-code font-medium rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer truncate ${
                              isCurrent
                                ? "bg-white text-[#1D4ED8] shadow-xs"
                                : "text-[#475569] hover:text-[#0F172A]"
                            }`}
                          >
                            {c.id}
                          </button>
                        );
                      })}
                    </div>
                    <div className="space-y-2">
                      {conflictClauses.map((c) => {
                        const doc = displayedBundle.documents.find(
                          (d) => d.id === c.docId
                        );
                        const facts: string[] = [];
                        if (c.capAmount != null) {
                          facts.push(
                            c.capAmount === 0
                              ? "Uncapped ($0)"
                              : `Cap $${c.capAmount.toLocaleString("en-US")}`
                          );
                        }
                        if (c.noticeDays != null)
                          facts.push(`${c.noticeDays}d notice`);
                        if (c.governingLaw) facts.push(c.governingLaw);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setSelectedClauseId(c.id)}
                            className={`w-full text-left text-[13px] pl-2.5 py-1 border-l-2 rounded-r focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer ${
                              selectedClause?.id === c.id
                                ? "border-[#1D4ED8] bg-[#EFF3F8]/60"
                                : "border-[#CBD5E1] hover:bg-[#F6F8FA]"
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-mono-code font-semibold text-[#0F172A] tabular-nums">
                                {c.id} (T{doc?.precedence ?? 1})
                              </span>
                              {facts.length > 0 && (
                                <span className="font-medium text-[#B91C1C] truncate tabular-nums">
                                  {facts.join(" · ")}
                                </span>
                              )}
                            </div>
                            <p className="text-[#475569] line-clamp-2 leading-snug mt-0.5">
                              {c.body}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {selectedClause ? (
                  <>
                    <div>
                      <div className="flex items-baseline justify-between gap-2 text-[13px]">
                        <span
                          translate="no"
                          className="font-mono-code font-semibold text-[#1D4ED8]"
                        >
                          {selectedClause.id}
                        </span>
                        <span className="text-[#475569]">
                          {formatTopicLabel(selectedClause.topic)}
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-[16px] font-semibold tracking-[-0.02em] leading-snug text-[#0F172A] text-balance">
                        {selectedClause.title}
                      </h3>
                      <p
                        className={`mt-2.5 text-[14px] leading-relaxed text-[#334155] whitespace-pre-line max-w-[65ch] ${
                          isSelectedStruck ? "line-through opacity-50" : ""
                        }`}
                      >
                        {selectedClause.body}
                      </p>
                    </div>

                    {/* What-If simulation controls separated by clean hairline divider */}
                    <div className="pt-4 border-t border-[#DCE3EC] space-y-3">
                      <div>
                        <h4 className="text-[14px] font-semibold text-[#0F172A]">
                          What-If redline simulation
                        </h4>
                        <p className="mt-1 text-[13px] text-[#475569] leading-relaxed">
                          Test an edit in an isolated Relate clone to see which
                          traps resolve or if a citation breaks.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleStrikeClause(selectedClause.id)}
                        className={`w-full inline-flex items-center justify-center gap-2 text-[13px] font-semibold px-3.5 py-2 rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer ${
                          isSelectedStruck
                            ? "bg-[#F0FDF4] border-[#86EFAC] text-[#15803D] hover:bg-[#DCFCE7]"
                            : "bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C] hover:bg-[#FEE2E2]"
                        }`}
                      >
                        {isSelectedStruck ? (
                          <>
                            <RotateCcw className="w-4 h-4" aria-hidden="true" />
                            Restore clause {selectedClause.id}
                          </>
                        ) : (
                          <>
                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                            Strike clause {selectedClause.id}
                          </>
                        )}
                      </button>

                      {baseBundle?.amendments
                        .filter(
                          (a) =>
                            a.fromClauseId === selectedClause.id &&
                            a.targetType === "DefinedTerm"
                        )
                        .map((a) => {
                          const term = baseBundle.definedTerms.find(
                            (t) => t.id === a.targetId
                          );
                          const reverted = mutations.some(
                            (m) =>
                              m.type === "revert_term" && m.termId === a.targetId
                          );
                          return (
                            <button
                              key={a.targetId}
                              type="button"
                              onClick={() => toggleRevertTerm(a.targetId)}
                              className="w-full text-[13px] font-medium px-3.5 py-2 rounded-md border border-[#CBD5E1] bg-[#F6F8FA] text-[#0F172A] hover:bg-[#EFF3F8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer"
                            >
                              {reverted
                                ? `Re-apply amendment to “${term?.name}”`
                                : `Revert “${term?.name}” to base definition`}
                            </button>
                          );
                        })}

                      {!isSelectedStruck &&
                        (selectedClause.capAmount != null ||
                          selectedClause.noticeDays != null) && (
                          <div className="pt-2 space-y-3">
                            {selectedClause.capAmount != null && (
                              <label className="block">
                                <span className="text-[13px] font-medium text-[#475569]">
                                  Liability cap (USD, 0 for uncapped)
                                </span>
                                <input
                                  name="capAmount"
                                  type="number"
                                  inputMode="numeric"
                                  autoComplete="off"
                                  spellCheck={false}
                                  step={10000}
                                  min={0}
                                  value={capDraft}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setCapDraft(raw);
                                    if (raw.trim() === "") return;
                                    const val = Number(raw);
                                    if (Number.isFinite(val) && val >= 0) {
                                      applyParamOverride(selectedClause.id, {
                                        capAmount: val,
                                      });
                                    }
                                  }}
                                  onBlur={() => {
                                    if (
                                      capDraft.trim() === "" &&
                                      selectedClause.capAmount != null
                                    ) {
                                      setCapDraft(String(selectedClause.capAmount));
                                    }
                                  }}
                                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono-code text-[13px] text-[#0F172A] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
                                />
                              </label>
                            )}
                            {selectedClause.noticeDays != null && (
                              <label className="block">
                                <span className="text-[13px] font-medium text-[#475569]">
                                  Notice period (days)
                                </span>
                                <input
                                  name="noticeDays"
                                  type="number"
                                  inputMode="numeric"
                                  autoComplete="off"
                                  spellCheck={false}
                                  min={1}
                                  max={365}
                                  value={noticeDraft}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setNoticeDraft(raw);
                                    if (raw.trim() === "") return;
                                    const val = Number(raw);
                                    if (Number.isFinite(val) && val >= 1) {
                                      applyParamOverride(selectedClause.id, {
                                        noticeDays: val,
                                      });
                                    }
                                  }}
                                  onBlur={() => {
                                    if (
                                      noticeDraft.trim() === "" &&
                                      selectedClause.noticeDays != null
                                    ) {
                                      setNoticeDraft(String(selectedClause.noticeDays));
                                    }
                                  }}
                                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono-code text-[13px] text-[#0F172A] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
                                />
                              </label>
                            )}
                          </div>
                        )}
                    </div>

                    {mutations.length > 0 && (
                      <div className="pt-4 border-t border-[#DCE3EC] space-y-2">
                        <h4 className="text-[13px] font-semibold text-[#0F172A]">
                          Active redlines
                        </h4>
                        <ul className="space-y-1.5">
                          {mutations.map((m, idx) => (
                            <li
                              key={idx}
                              className="font-mono-code text-[13px] text-[#334155]"
                            >
                              {m.type === "strike_clause"
                                ? `Strike ${m.clauseId}`
                                : m.type === "revert_term"
                                  ? `Revert ${m.termId}`
                                  : `Override ${m.clauseId} (${[
                                      m.capAmount !== undefined
                                        ? `cap=$${m.capAmount}`
                                        : null,
                                      m.noticeDays !== undefined
                                        ? `notice=${m.noticeDays}d`
                                        : null,
                                    ]
                                      .filter(Boolean)
                                      .join(", ")})`}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-12 text-center space-y-2">
                    <FileText className="w-7 h-7 mx-auto text-[#94A3B8]" aria-hidden="true" />
                    <div className="text-[14px] font-semibold text-[#0F172A]">
                      Select a trap or clause
                    </div>
                    <p className="text-[13px] text-[#475569] leading-relaxed">
                      Click any node in the graph to read its contract text and
                      test redline simulations.
                    </p>
                  </div>
                )}
              </div>
          </div>
          </aside>
        )}
      </div>

      {/* Bottom Relate Cypher Console */}
      {displayedBundle && (
        <CypherDrawer
          engine={activeEngineState?.engine ?? null}
          activeQuery={searchResult?.cypherQuery || activeTrap?.cypherQuery || ""}
          open={cypherOpen}
          onToggle={() => setCypherOpen((v) => !v)}
        />
      )}

      <SamplePacksModal
        open={samplesModalOpen}
        fallbackFocusTarget={() => samplesButtonRef.current ?? fileInputRef.current}
        onLoadPack={(pack) => void handleLoadSamplePack(pack)}
        loadingPackId={loadingSampleId}
        disabled={uploading}
        error={uploadError}
        onClose={() => {
          sampleLoadAbortRef.current?.abort();
          setUploadError(null);
          setSamplesModalOpen(false);
        }}
      />

      <AiSettingsModal
        open={aiSettingsOpen}
        settings={aiSettings}
        fallbackFocusTarget={() => advisoryTabRef.current ?? inspectTabRef.current}
        onSave={handleSaveAiSettings}
        onClose={() => setAiSettingsOpen(false)}
      />
    </div>
  );
}

function TrapRow({
  trap,
  active,
  statusTag,
  onClick,
}: {
  trap: Trap;
  active: boolean;
  statusTag?: string;
  onClick: () => void;
}) {
  const accentText =
    trap.severity === "CRITICAL"
      ? "text-[#B91C1C]"
      : trap.severity === "HIGH"
        ? "text-[#B45309]"
        : "text-[#1D4ED8]";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left px-4 py-3.5 border-l-3 transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1D4ED8]/40 cursor-pointer ${
        active
          ? "bg-[#EFF3F8] border-l-[#1D4ED8]"
          : "bg-white border-l-transparent hover:bg-[#F6F8FA]"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className={`font-semibold ${accentText}`}>
          {formatCategoryLabel(trap.category)}
        </span>
        <span className="text-[#475569] shrink-0">
          {statusTag ??
            (trap.severity === "CRITICAL"
              ? "Critical"
              : trap.severity === "HIGH"
                ? "High"
                : "Medium")}
        </span>
      </div>
      <div className="mt-1 text-[14px] font-semibold text-[#0F172A] leading-snug">
        {trap.title}
      </div>
      <p className="mt-1 text-[13px] text-[#475569] line-clamp-2 leading-snug">
        {trap.summary}
      </p>
    </button>
  );
}
