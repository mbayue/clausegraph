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
import { DEMO_BUNDLES } from "../core/demoBundles.ts";
import { extractWordText } from "../core/docxExtract.ts";
import { EMBEDDING_DIM, EMBEDDING_PROFILES } from "../core/embedder.ts";
import { embedQueryNeural, embedTextsNeural } from "../core/neuralEmbedder.ts";
import { parseContractBundle, type RawDocumentInput } from "../core/parser.ts";
import { extractPdfText } from "../core/pdfExtract.ts";
import { initRelateBrowser, type RelateEngine } from "../core/relateEngine.ts";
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
import { CypherDrawer } from "./components/CypherDrawer.tsx";
import {
  ClauseFlowNode,
  MissingFlowNode,
  TermFlowNode,
  TierHeaderNode,
} from "./components/GraphNodes.tsx";
import { buildFlowGraph } from "./graphLayout.ts";

const NODE_TYPES: NodeTypes = {
  clauseNode: ClauseFlowNode,
  termNode: TermFlowNode,
  missingNode: MissingFlowNode,
  tierHeader: TierHeaderNode,
};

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
  const [bundleId, setBundleId] = useState<string>(() => {
    const savedId = initialSavedIdRef.current;
    if (savedId && DEMO_BUNDLES.some((b) => b.id === savedId)) {
      return savedId;
    }
    return DEMO_BUNDLES[0].id;
  });
  const [baseBundle, setBaseBundle] = useState<ContractBundle>(() => {
    const savedId = initialSavedIdRef.current;
    const foundDemo = DEMO_BUNDLES.find((b) => b.id === savedId);
    return (foundDemo ?? DEMO_BUNDLES[0]).build();
  });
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
  const [cypherOpen, setCypherOpen] = useState(false);
  const [copiedMemo, setCopiedMemo] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResult, setSearchResult] = useState<HybridSearchResult | null>(
    null
  );
  const [searchError, setSearchError] = useState<string | null>(null);

  const [embeddingProfile, setEmbeddingProfile] =
    useState<EmbeddingProfileId>("deterministic-64");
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Hydrate uploaded deals from IndexedDB on startup without clobbering user actions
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
    if (embeddingProfile !== "neural-minilm-384") {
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
    embedTextsNeural(
      missing.map((c) => `${c.title} ${c.body}`),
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
    )
      .then((vectors) => {
        if (controller.signal.aborted) return;
        missing.forEach((clause, idx) => {
          cache.set(`${clause.title}\u0000${clause.body}`, vectors[idx]);
        });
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
              : "Failed to load local MiniLM neural embedder.",
        });
        setEmbeddingProfile("deterministic-64");
      });

    return () => {
      controller.abort();
    };
  }, [embeddingProfile, baseBundle]);

  const seededBaseBundle = useMemo<ContractBundle>(() => {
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
          c.embedding &&
          c.embedding.length === EMBEDDING_DIM &&
          c.embedding.every((v) => typeof v === "number" && Number.isFinite(v))
            ? c.embedding
            : undefined,
      })),
    };
  }, [baseBundle, embeddingProfile, neuralCacheTick]);

  // Effect 1: Build baseline Relate engine whenever seededBaseBundle changes
  useEffect(() => {
    if (!wasmReady) return;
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

      // Preserve current trap/clause focus across profile toggles when still valid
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

  // Effect 2: Synchronize active engine + What-If simulation only against matching baseline
  useEffect(() => {
    if (!wasmReady || !baselineState || baselineState.bundle !== seededBaseBundle) {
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

  const selectedClause = useMemo(() => {
    if (!selectedClauseId) return null;
    return (
      displayedBundle.clauses.find((c) => c.id === selectedClauseId) ??
      seededBaseBundle.clauses.find((c) => c.id === selectedClauseId) ??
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

  const { nodes, edges } = useMemo(
    () =>
      buildFlowGraph(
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
      ),
    [displayedBundle, displayedTraps, activeTrap, selectedClauseId, searchResult]
  );

  const conflictClauses = useMemo(() => {
    if (!activeTrap || activeTrap.involvedClauseIds.length < 2) return [];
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
          baseBundle.clauses.find((c) => c.id === id)
      )
      .filter((c): c is NonNullable<typeof c> => Boolean(c));
  }, [activeTrap, displayedBundle, baseBundle]);

  const handleChangePrecedence = (docId: string, tier: number) => {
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
    if (!customBundles.some((b) => b.id === bundleId)) return;
    userSelectedRef.current = true;
    const idToDelete = bundleId;
    setCustomBundles((prev) => prev.filter((b) => b.id !== idToDelete));
    setBundleId(DEMO_BUNDLES[0].id);
    saveActiveBundleId(DEMO_BUNDLES[0].id);
    setMutations([]);
    setActiveTrapId(null);
    setSelectedClauseId(null);
    setBaseBundle(DEMO_BUNDLES[0].build());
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
  };

  const downloadSeedCypher = () => {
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
    const demo = DEMO_BUNDLES.find((b) => b.id === id);
    if (demo) {
      setBundleId(id);
      saveActiveBundleId(id);
      setMutations([]);
      setActiveTrapId(null);
      setSelectedClauseId(null);
      setBaseBundle(demo.build());
      return;
    }
    const custom = customBundles.find((b) => b.id === id);
    if (custom) {
      setBundleId(id);
      saveActiveBundleId(id);
      setMutations([]);
      setActiveTrapId(null);
      setSelectedClauseId(custom.clauses[0]?.id ?? null);
      setBaseBundle(custom);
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
    setSelectedClauseId(bundle.clauses[0]?.id ?? null);
    setBaseBundle(bundle);
    void saveCustomBundle(bundle).then((res) => {
      if (!res.ok && res.error) setUploadError(res.error);
    });
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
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
        if (/\.pdf$/i.test(file.name)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const content = await extractPdfText(buf);
          rawInputs.push({ filename: file.name, content });
        } else if (/\.docx?$/i.test(file.name)) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const content = await extractWordText(buf, file.name);
          rawInputs.push({ filename: file.name, content });
        } else {
          const content = await file.text();
          rawInputs.push({ filename: file.name, content });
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
      setUploadError(
        err instanceof Error ? err.message : "Failed to parse uploaded file."
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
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
      if (memoCopyTimerRef.current !== null) {
        window.clearTimeout(memoCopyTimerRef.current);
      }
      if (redlineCopyTimerRef.current !== null) {
        window.clearTimeout(redlineCopyTimerRef.current);
      }
    };
  }, []);

  const copyRedlineMemo = async () => {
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
    if (!activeTrap) return null;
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
  }, [
    activeTrap,
    displayedBundle.id,
    displayedBundle.embeddingProfile,
    displayedBundle.documents,
    aiSettings,
    mutations,
  ]);

  useEffect(() => {
    setAdvisoryError(null);
    return () => {
      advisoryAbortRef.current?.abort();
      advisoryAbortRef.current = null;
      setAdvisoryLoadingKey(null);
    };
  }, [currentAdvisoryKey]);

  const handleSaveAiSettings = (next: StoredAiSettings) => {
    if (!next.enabled || next.kind !== aiSettings.kind || next.baseUrl !== aiSettings.baseUrl || next.model !== aiSettings.model) {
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
    if (!activeTrap || !currentAdvisoryKey) return;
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
        err instanceof Error ? err.message : "Failed to generate AI Advisory."
      );
    } finally {
      if (advisoryAbortRef.current === controller) {
        advisoryAbortRef.current = null;
      }
      setAdvisoryLoadingKey((curr) => (curr === keySnapshot ? null : curr));
    }
  };

  const onNodeClick = useCallback((_: React.MouseEvent, node: Node) => {
    if (node.type === "clauseNode") {
      setSelectedClauseId(node.id);
    }
  }, []);

  if (wasmError) {
    return (
      <div className="h-screen flex items-center justify-center p-8 bg-[#F6F8FA]">
        <div className="max-w-md rounded-xl border border-[#FECACA] bg-white p-6 shadow-sm">
          <h1 className="text-[18px] font-semibold text-[#DC2626]">
            Relate WASM initialization failed
          </h1>
          <p className="mt-2 text-[14px] text-[#475569] font-mono-code">
            {wasmError}
          </p>
        </div>
      </div>
    );
  }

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
              Drop contracts to analyze locally
            </div>
            <p className="mt-1 text-[13px] text-[#475569]">
              Supports .md, .txt, .pdf, .docx, and ClauseGraph .json bundles
            </p>
          </div>
        </div>
      )}

      <a
        href="#main-graph"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-1.5 focus:rounded-md focus:bg-[#1D4ED8] focus:text-white focus:text-[13px] focus:font-semibold"
      >
        Skip to contract graph
      </a>

      {/* Single-line architectural top bar */}
      <header className="h-14 px-4 border-b border-[#DCE3EC] bg-white flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-[#0F172A] text-white flex items-center justify-center">
              <Scale className="w-4 h-4" aria-hidden="true" />
            </div>
            <h1
              translate="no"
              className="text-[18px] xl:text-[19px] font-bold tracking-[-0.03em] text-[#0F172A]"
            >
              ClauseGraph
            </h1>
          </div>

          <div className="h-5 w-px bg-[#DCE3EC] hidden sm:block" />

          <select
            name="contractBundle"
            aria-label="Select contract bundle"
            value={bundleId}
            onChange={(e) => switchBundle(e.target.value)}
            className="text-[13px] font-medium bg-[#F6F8FA] border border-[#CBD5E1] rounded-md px-2.5 py-1.5 text-[#0F172A] min-w-[96px] max-w-[125px] xl:max-w-[195px] truncate cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
          >
            <optgroup label="Demo bundles">
              {DEMO_BUNDLES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </optgroup>
            {customBundles.length > 0 && (
              <optgroup label="Uploaded deals">
                {customBundles.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          {customBundles.some((b) => b.id === bundleId) && (
            <button
              type="button"
              onClick={deleteCurrentCustomBundle}
              aria-label="Remove uploaded deal"
              title="Remove uploaded deal"
              className="p-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#475569] hover:text-[#DC2626] hover:border-[#FECACA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          <input
            ref={fileInputRef}
            name="contractFiles"
            aria-label="Upload contract files"
            type="file"
            multiple
            accept=".md,.txt,.pdf,.docx,.doc,.json"
            className="hidden"
            onChange={(e) => handleUploadFiles(e.target.files)}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            aria-busy={uploading}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium px-2.5 py-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#EFF3F8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer shrink-0"
          >
            <Upload className="w-3.5 h-3.5 text-[#475569]" aria-hidden="true" />
            {uploading ? "Parsing…" : "Upload"}
          </button>

          {/* Hybrid Context Search (Relate Vector + 1-hop Graph) */}
          <div className="relative flex items-center min-w-[92px] w-[110px] lg:w-[130px] xl:w-[210px]">
            <Search
              className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 pointer-events-none"
              aria-hidden="true"
            />
            <input
              name="hybridSearch"
              type="text"
              role="searchbox"
              autoComplete="off"
              aria-label="Hybrid Context Search across clauses"
              placeholder="Search clauses…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-7 py-1.5 text-[13px] rounded-md border border-[#CBD5E1] bg-[#F6F8FA] text-[#0F172A] placeholder:text-[#64748B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:bg-white focus-visible:border-[#1D4ED8]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
                className="absolute right-2 p-0.5 rounded text-[#64748B] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Embedding Profile toggle (Deterministic 64d vs Local Neural MiniLM 384d) */}
          <div
            role="group"
            aria-label="Embedding profile for clause vector index"
            className="inline-flex items-center rounded-md border border-[#CBD5E1] bg-[#F6F8FA] p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setNeuralState({ loading: false, error: null });
                setEmbeddingProfile("deterministic-64");
              }}
              aria-pressed={activeEngineState?.profile !== "neural-minilm-384"}
              title="Instant deterministic 64-dim legal-concept embeddings (zero downloads)"
              className={`px-2 py-1 text-[12px] font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 ${
                embeddingProfile === "deterministic-64"
                  ? "bg-white text-[#0F172A] shadow-2xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              64d
            </button>
            <button
              type="button"
              onClick={() => {
                setNeuralState((prev) => ({ ...prev, error: null }));
                setEmbeddingProfile("neural-minilm-384");
              }}
              aria-pressed={activeEngineState?.profile === "neural-minilm-384"}
              aria-busy={neuralState.loading}
              aria-label="Local Neural 384-dim Embedding Profile"
              title="Local neural 384-dim MiniLM embeddings via in-browser ONNX (~23 MB cached)"
              className={`inline-flex items-center gap-1 px-2 py-1 text-[12px] font-medium rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 ${
                embeddingProfile === "neural-minilm-384"
                  ? "bg-[#1D4ED8] text-white shadow-2xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              <Cpu className="w-3 h-3" aria-hidden="true" />
              {neuralState.loading ? (
                <span>
                  MiniLM <span className="hidden xl:inline">{neuralState.progress ?? "…"}%</span>
                </span>
              ) : (
                <span>
                  384d<span className="hidden xl:inline"> Neural</span>
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0" aria-live="polite">
          {simulation ? (
            <div className="flex items-center gap-2 text-[13px]">
              <span className="font-semibold text-[#15803D]">
                -{simulation.resolvedTraps.length} resolved
              </span>
              {simulation.newTraps.length > 0 && (
                <span className="font-semibold text-[#DC2626]">
                  +{simulation.newTraps.length} new
                </span>
              )}
              <span className="hidden xl:inline text-[#475569]">{simulation.elapsedMs}ms</span>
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
            <span className="text-[13px] font-semibold text-[#DC2626]">
              {displayedTraps.length} trap{displayedTraps.length === 1 ? "" : "s"} found
            </span>
          )}

          <button
            type="button"
            onClick={() => setAiSettingsOpen(true)}
            aria-label="Configure optional AI Advisory settings"
            title="Optional AI Advisory (Local Ollama or BYOK)"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium px-2.5 py-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#EFF3F8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
            <span>AI</span>
            {isAiAdvisoryReady(aiSettings) && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-[#15803D]"
                aria-hidden="true"
              />
            )}
          </button>

          <button
            type="button"
            onClick={copyRedlineMemo}
            className="inline-flex items-center gap-1.5 text-[13px] font-semibold px-3 py-1.5 rounded-md bg-[#1D4ED8] text-white hover:bg-[#1E40AF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/50 focus-visible:ring-offset-1 smooth-interactive cursor-pointer shrink-0 whitespace-nowrap"
          >
            {copiedMemo ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Copied memo
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  Export<span className="hidden xl:inline"> redline</span> memo
                </span>
              </>
            )}
          </button>
        </div>
      </header>

      {neuralState.loading && (
        <div
          role="status"
          aria-live="polite"
          className="px-5 py-2 bg-[#EFF6FF] border-b border-[#BFDBFE] text-[13px] text-[#1E40AF] flex items-center justify-between"
        >
          <span>
            Preparing 384-dim neural Embedding Profile and indexing clauses…
            {typeof neuralState.progress === "number" && (
              <span aria-hidden="true"> ({neuralState.progress}%)</span>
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
            Local neural embeddings unavailable ({neuralState.error}). Continuing with Deterministic 64-dim index.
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

      {uploadError && (
        <div
          role="alert"
          aria-live="polite"
          className="px-5 py-2.5 bg-[#FEF2F2] border-b border-[#FECACA] text-[13px] text-[#DC2626] flex items-center justify-between"
        >
          <span>
            Upload error: {uploadError.replace(/\.+$/, "")}. Try selecting .md,
            .txt, .pdf, .docx, or .json files.
          </span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            aria-label="Dismiss upload error"
            className="p-1 rounded text-[#991B1B] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 3-pane workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Left rail: Trap inbox + Precedence hierarchy */}
        <aside className="w-[332px] border-r border-[#DCE3EC] bg-white flex flex-col min-h-0 shrink-0">
          <div className="px-4 py-3 border-b border-[#DCE3EC] flex items-baseline justify-between">
            <h2 className="text-[14px] font-semibold text-[#0F172A]">
              Trap inbox ({displayedTraps.length})
            </h2>
            {activeTrap && (
              <button
                type="button"
                onClick={() => setActiveTrapId(null)}
                className="text-[13px] font-medium text-[#1D4ED8] hover:underline cursor-pointer"
              >
                Show all
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-[#EFF3F8]">
            {!wasmReady && (
              <div className="p-5 text-[14px] text-[#475569]">
                Initializing Relate WASM engine…
              </div>
            )}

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
                <div className="text-[13px] font-semibold text-[#15803D]">
                  Resolved ({simulation.resolvedTraps.length})
                </div>
                {simulation.resolvedTraps.map((trap) => (
                  <div
                    key={trap.id}
                    className="flex items-center gap-2 text-[13px] text-[#15803D]"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="line-through">{trap.title}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Precedence hierarchy (editable tiers + seed.cypher export) */}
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
                        <select
                          aria-label={`Precedence tier for ${doc.id}`}
                          value={doc.precedence}
                          onChange={(e) =>
                            handleChangePrecedence(doc.id, Number(e.target.value))
                          }
                          className="font-mono-code text-[13px] font-semibold bg-white border border-[#CBD5E1] rounded px-1.5 py-0.5 text-[#0F172A] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40"
                        >
                          <option value={1}>T1</option>
                          <option value={2}>T2</option>
                          <option value={3}>T3</option>
                          <option value={4}>T4</option>
                          <option value={5}>T5</option>
                        </select>
                        <span className="font-medium text-[#0F172A] truncate">
                          {doc.id}
                        </span>
                      </div>
                      <span className="text-[#475569] shrink-0">
                        {count} clause{count === 1 ? "" : "s"}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>
        </aside>

        {/* Center canvas: Interactive contract graph */}
        <main id="main-graph" className="flex-1 relative min-w-0 bg-[#F6F8FA]">
          {searchError ? (
            <div className="absolute top-3.5 left-4 right-4 z-10 pointer-events-none flex justify-center">
              <div
                role="alert"
                aria-live="polite"
                className="pointer-events-auto max-w-2xl w-full rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 flex items-center justify-between gap-3 text-[13px] text-[#DC2626] shadow-sm"
              >
                <span>Search error: {searchError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setSearchError(null);
                  }}
                  aria-label="Dismiss search error"
                  className="p-1 rounded text-[#991B1B] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : searchResult ? (
            <div className="absolute top-3.5 left-4 right-4 z-10 pointer-events-none flex justify-center">
              <div className="pointer-events-auto max-w-2xl w-full rounded-lg border border-[#BFDBFE] bg-white/95 backdrop-blur-sm shadow-sm px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="text-[13px] text-[#0F172A]">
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
                      className="p-1 rounded text-[#475569] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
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
                        onClick={() => setSelectedClauseId(hit.clauseId)}
                        className="text-[13px] text-left rounded hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
                      >
                        <span className="font-mono-code font-semibold text-[#1D4ED8]">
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
                    No clauses matched above threshold. Try terms like liability,
                    breach, arbitration, or indemnity.
                  </p>
                )}
              </div>
            </div>
          ) : activeTrap ? (
            <div className="absolute top-3.5 left-4 right-4 z-10 pointer-events-none flex justify-center">
              <div className="pointer-events-auto max-w-2xl w-full rounded-lg border border-[#DCE3EC] bg-white/95 backdrop-blur-sm shadow-sm px-4 py-3 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2.5">
                    <span
                      className={`text-[13px] font-semibold ${
                        activeTrap.severity === "CRITICAL"
                          ? "text-[#DC2626]"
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
                    <span className="text-[14px] font-semibold text-[#0F172A]">
                      {activeTrap.title}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-[#475569] leading-relaxed">
                    {activeTrap.summary}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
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
                    className="p-1 rounded text-[#475569] hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          ) : null}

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
              className="!border !border-[#DCE3EC] !rounded-lg !bg-white"
            />
          </ReactFlow>
        </main>

        {/* Right inspector: Clause text + What-If simulation */}
        <aside className="w-[356px] border-l border-[#DCE3EC] bg-white flex flex-col min-h-0 shrink-0">
          <div className="px-4 py-3 border-b border-[#DCE3EC] flex items-baseline justify-between">
            <h2 className="text-[14px] font-semibold text-[#0F172A]">
              Clause inspector
            </h2>
            {mutations.length > 0 && (
              <button
                type="button"
                onClick={() => setMutations([])}
                className="text-[13px] font-medium text-[#DC2626] hover:underline cursor-pointer"
              >
                Reset {mutations.length} edit{mutations.length > 1 ? "s" : ""}
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
            {/* Conflict Comparison when active Trap spans 2+ clauses */}
            {!searchResult && conflictClauses.length >= 2 && activeTrap && (
              <div className="pb-4 border-b border-[#DCE3EC] space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-[#0F172A]">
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
                    if (c.noticeDays != null) facts.push(`${c.noticeDays}d notice`);
                    if (c.governingLaw) facts.push(c.governingLaw);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedClauseId(c.id)}
                        className={`w-full text-left text-[13px] pl-2.5 py-0.5 border-l-2 rounded-r focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer ${
                          selectedClause?.id === c.id
                            ? "border-[#1D4ED8] bg-[#EFF3F8]/60"
                            : "border-[#CBD5E1] hover:bg-[#F6F8FA]"
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-mono-code font-semibold text-[#0F172A]">
                            {c.id} (T{doc?.precedence ?? 1})
                          </span>
                          {facts.length > 0 && (
                            <span className="font-medium text-[#DC2626] truncate">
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
                    <span translate="no" className="font-mono-code font-semibold text-[#1D4ED8]">
                      {selectedClause.id}
                    </span>
                    <span className="text-[#475569]">
                      {formatTopicLabel(selectedClause.topic)}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-[18px] font-semibold tracking-[-0.02em] leading-snug text-[#0F172A]">
                    {selectedClause.title}
                  </h3>
                  <p
                    className={`mt-3 text-[14px] leading-relaxed text-[#334155] whitespace-pre-line max-w-[65ch] ${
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
                        : "bg-[#FEF2F2] border-[#FECACA] text-[#DC2626] hover:bg-[#FEE2E2]"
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

                  {baseBundle.amendments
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
                        (m) => m.type === "revert_term" && m.termId === a.targetId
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
                              value={selectedClause.capAmount}
                              onChange={(e) => {
                                if (e.target.value === "") return;
                                const val = Number(e.target.value);
                                if (!Number.isNaN(val) && val >= 0) {
                                  applyParamOverride(selectedClause.id, {
                                    capAmount: val,
                                  });
                                }
                              }}
                              className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono-code text-[13px] text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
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
                              value={selectedClause.noticeDays}
                              onChange={(e) => {
                                if (e.target.value === "") return;
                                const val = Number(e.target.value);
                                if (!Number.isNaN(val) && val >= 1) {
                                  applyParamOverride(selectedClause.id, {
                                    noticeDays: val,
                                  });
                                }
                              }}
                              className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono-code text-[13px] text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 focus-visible:border-[#1D4ED8]"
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
                <FileText className="w-7 h-7 mx-auto text-[#94A3B8]" />
                <div className="text-[14px] font-semibold text-[#0F172A]">
                  Select a trap or clause
                </div>
                <p className="text-[13px] text-[#475569] leading-relaxed">
                  Click any node in the graph to read its contract text and test
                  redline simulations.
                </p>
              </div>
            )}

            {!searchResult && activeTrap && currentAdvisoryKey && (
              <div className="pt-4 border-t border-[#DCE3EC] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[13px] font-semibold text-[#0F172A] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8]" aria-hidden="true" />
                    AI Advisory (Optional)
                  </h4>
                  <button
                    type="button"
                    onClick={() => setAiSettingsOpen(true)}
                    className="text-[12px] font-medium text-[#1D4ED8] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 rounded cursor-pointer"
                  >
                    {isAiAdvisoryReady(aiSettings) ? "Settings" : "Configure"}
                  </button>
                </div>

                {!isAiAdvisoryReady(aiSettings) ? (
                  <div className="rounded-lg border border-[#DCE3EC] bg-[#F6F8FA] p-3 space-y-2">
                    <p className="text-[12px] text-[#475569] leading-relaxed">
                      Draft plain-English impact and redline wording using Local
                      Ollama or your own API key. Traps remain 100% deterministic.
                    </p>
                    <button
                      type="button"
                      onClick={() => setAiSettingsOpen(true)}
                      className="w-full text-[13px] font-medium px-3 py-1.5 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#EFF3F8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 cursor-pointer"
                    >
                      Configure Local Ollama or BYOK
                    </button>
                  </div>
                ) : (
                  (() => {
                    const advisory = advisoryCache[currentAdvisoryKey];
                    const isGenerating = advisoryLoadingKey === currentAdvisoryKey;
                    const groundedIds = getGroundedClauseIds(
                      activeTrap,
                      displayedBundle
                    );
                    const isLocal = isLocalProviderUrl(aiSettings.baseUrl);
                    const host = getProviderHostname(aiSettings.baseUrl) ?? "provider";

                    return (
                      <div className="space-y-2.5">
                        <div className="text-[12px] text-[#475569]">
                          {isLocal ? (
                            <span>
                              Local ({host}) · {aiSettings.model}
                            </span>
                          ) : (
                            <span className="text-[#92400E]">
                              External (HTTPS) · {host} · {groundedIds.length} clause
                              {groundedIds.length === 1 ? "" : "s"} only
                            </span>
                          )}
                        </div>

                        {isGenerating ? (
                          <div className="flex items-center gap-2">
                            <div className="flex-1 text-[13px] text-[#1D4ED8] font-medium">
                              Generating grounded advisory…
                            </div>
                            <button
                              type="button"
                              onClick={() => advisoryAbortRef.current?.abort()}
                              className="text-[12px] font-medium px-2.5 py-1 rounded-md border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F6F8FA] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleGenerateAdvisory()}
                            className="w-full inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold px-3 py-1.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer"
                          >
                            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                            {advisory ? "Regenerate AI Advisory" : "Generate AI Advisory"}
                          </button>
                        )}

                        {advisoryError && (
                          <div
                            role="alert"
                            className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[12px] text-[#DC2626]"
                          >
                            {advisoryError}
                          </div>
                        )}

                        {advisory && (
                          <div className="rounded-lg border border-[#BFDBFE] bg-[#F8FAFC] p-3 space-y-2.5 text-[13px]">
                            <div className="text-[11px] font-medium text-[#475569]">
                              AI Advisory · Grounded in{" "}
                              <span className="font-mono-code text-[#0F172A]">
                                {advisory.groundedClauseIds.join(", ") || activeTrap.id}
                              </span>{" "}
                              · Not legal advice
                            </div>

                            <div>
                              <div className="text-[12px] font-semibold text-[#0F172A]">
                                Plain-English risk
                              </div>
                              <p className="mt-0.5 text-[13px] text-[#334155] leading-relaxed">
                                {advisory.plainEnglishRisk}
                              </p>
                            </div>

                            <div>
                              <div className="text-[12px] font-semibold text-[#0F172A]">
                                Negotiation talking point
                              </div>
                              <p className="mt-0.5 text-[13px] text-[#334155] leading-relaxed">
                                {advisory.negotiationTalkingPoint}
                              </p>
                            </div>

                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[12px] font-semibold text-[#0F172A]">
                                  Suggested redline wording
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const keySnapshot = currentAdvisoryKey;
                                    void copyText(advisory.suggestedRedline).then(() => {
                                      setCopiedRedlineKey(keySnapshot);
                                      if (redlineCopyTimerRef.current !== null) {
                                        window.clearTimeout(redlineCopyTimerRef.current);
                                      }
                                      redlineCopyTimerRef.current = window.setTimeout(() => {
                                        redlineCopyTimerRef.current = null;
                                        setCopiedRedlineKey((curr) =>
                                          curr === keySnapshot ? null : curr
                                        );
                                      }, 1800);
                                    });
                                  }}
                                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1D4ED8] hover:underline cursor-pointer"
                                >
                                  {copiedRedlineKey === currentAdvisoryKey ? (
                                    <>
                                      <Check className="w-3 h-3" aria-hidden="true" />
                                      Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" aria-hidden="true" />
                                      Copy
                                    </>
                                  )}
                                </button>
                              </div>
                              <p className="mt-1 rounded border border-[#DCE3EC] bg-white p-2 font-mono-code text-[12px] text-[#0F172A] whitespace-pre-line">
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
          </div>
        </aside>
      </div>

      {/* Bottom Relate Cypher Console */}
      <CypherDrawer
        engine={activeEngineState?.engine ?? null}
        activeQuery={searchResult?.cypherQuery || activeTrap?.cypherQuery || ""}
        open={cypherOpen}
        onToggle={() => setCypherOpen((v) => !v)}
      />

      <AiSettingsModal
        open={aiSettingsOpen}
        settings={aiSettings}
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
  const severityColor =
    trap.severity === "CRITICAL"
      ? "text-[#DC2626]"
      : trap.severity === "HIGH"
        ? "text-[#B45309]"
        : "text-[#1D4ED8]";

  const leftBar =
    trap.severity === "CRITICAL"
      ? "border-l-[#DC2626]"
      : trap.severity === "HIGH"
        ? "border-l-[#B45309]"
        : "border-l-[#1D4ED8]";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left px-4 py-3 border-l-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1D4ED8]/40 smooth-interactive cursor-pointer ${
        active
          ? `${leftBar} bg-[#EFF3F8]`
          : "border-l-transparent bg-white hover:bg-[#F6F8FA]"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className={`font-semibold ${severityColor}`}>
          {statusTag ??
            (trap.severity === "CRITICAL"
              ? "Critical"
              : trap.severity === "HIGH"
                ? "High"
                : "Medium")}
        </span>
        <span className="text-[#475569] truncate">
          {formatCategoryLabel(trap.category)}
        </span>
      </div>
      <div className="mt-1 text-[14px] font-semibold text-[#0F172A] leading-snug">
        {trap.title}
      </div>
      <p className="mt-1 text-[13px] text-[#475569] line-clamp-2 leading-relaxed">
        {trap.summary}
      </p>
    </button>
  );
}
