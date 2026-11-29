import type { ContractBundle, Trap } from "../types.ts";

export type AdvisoryProviderKind =
  | "ollama"
  | "anthropic"
  | "openai"
  | "gemini"
  | "openrouter"
  | "custom";

export interface AdvisoryProviderPreset {
  kind: AdvisoryProviderKind;
  label: string;
  defaultBaseUrl: string;
  defaultModel: string;
  requiresApiKey: boolean;
}

export const PROVIDER_PRESETS: Record<AdvisoryProviderKind, AdvisoryProviderPreset> = {
  ollama: {
    kind: "ollama",
    label: "Local Ollama (Private)",
    defaultBaseUrl: "http://localhost:11434/v1",
    defaultModel: "llama3.2",
    requiresApiKey: false,
  },
  anthropic: {
    kind: "anthropic",
    label: "Anthropic Claude (BYOK)",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-5",
    requiresApiKey: true,
  },
  openai: {
    kind: "openai",
    label: "OpenAI (BYOK)",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    requiresApiKey: true,
  },
  gemini: {
    kind: "gemini",
    label: "Google Gemini (BYOK)",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    requiresApiKey: true,
  },
  openrouter: {
    kind: "openrouter",
    label: "OpenRouter (BYOK)",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    requiresApiKey: true,
  },
  custom: {
    kind: "custom",
    label: "Custom OpenAI-Compatible",
    defaultBaseUrl: "http://localhost:8080/v1",
    defaultModel: "",
    requiresApiKey: true,
  },
};

export interface AdvisoryProviderConfig {
  kind: AdvisoryProviderKind;
  baseUrl: string;
  model: string;
  apiKey?: string;
}

export interface TrapAdvisory {
  trapId: string;
  model: string;
  providerKind: AdvisoryProviderKind;
  groundedClauseIds: string[];
  plainEnglishRisk: string;
  negotiationTalkingPoint: string;
  suggestedRedline: string;
  generatedAt: string;
}

export interface ChatMessage {
  role: "system" | "user";
  content: string;
}

function parseHttpUrlNoCredentials(baseUrl: string): URL | null {
  try {
    const parsed = new URL(baseUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isLocalProviderUrl(baseUrl: string): boolean {
  const parsed = parseHttpUrlNoCredentials(baseUrl);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function getProviderHostname(baseUrl: string): string | null {
  const parsed = parseHttpUrlNoCredentials(baseUrl);
  return parsed ? parsed.hostname : null;
}

export function validateProviderUrl(baseUrl: string): {
  valid: boolean;
  hostname?: string;
  isLocal?: boolean;
  error?: string;
} {
  const parsed = parseHttpUrlNoCredentials(baseUrl);
  if (!parsed) {
    return {
      valid: false,
      error: "Enter a valid http:// or https:// provider URL without embedded credentials.",
    };
  }
  const local = isLocalProviderUrl(baseUrl);
  if (!local && parsed.protocol !== "https:") {
    return {
      valid: false,
      error: `External provider ${parsed.hostname} must use https:// to protect API keys and Clause text.`,
    };
  }
  return { valid: true, hostname: parsed.hostname, isLocal: local };
}

export function isProviderConfigured(config: AdvisoryProviderConfig): boolean {
  const urlCheck = validateProviderUrl(config.baseUrl);
  if (!urlCheck.valid) return false;
  if (!config.model.trim()) return false;
  if (!urlCheck.isLocal && !config.apiKey?.trim()) return false;
  return true;
}

export function getGroundedClauseIds(trap: Trap, bundle: ContractBundle): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const cid of trap.involvedClauseIds) {
    if (seen.has(cid)) continue;
    if (bundle.clauses.some((c) => c.id === cid)) {
      seen.add(cid);
      ordered.push(cid);
    }
  }
  return ordered;
}

export function buildGroundedAdvisoryMessages(
  trap: Trap,
  bundle: ContractBundle
): ChatMessage[] {
  const docById = new Map(bundle.documents.map((d) => [d.id, d]));
  const involvedClauseIds = getGroundedClauseIds(trap, bundle);
  const clauseById = new Map(bundle.clauses.map((c) => [c.id, c]));
  const involvedNodeSet = new Set(trap.involvedNodeIds);

  const clauseBlocks = involvedClauseIds
    .map((id) => clauseById.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .map((c) => {
      const doc = docById.get(c.docId);
      const attrs: string[] = [
        `Document: ${c.docId}${doc ? ` (${doc.docType}, Precedence T${doc.precedence})` : ""}`,
        `Section: ${c.sectionId}`,
        `Title: ${c.title}`,
      ];
      if (c.capAmount != null) {
        attrs.push(
          `Liability Cap: ${c.capAmount === 0 ? "Uncapped ($0)" : `$${c.capAmount.toLocaleString("en-US")}`}`
        );
      }
      if (c.noticeDays != null) attrs.push(`Notice Period: ${c.noticeDays} days`);
      if (c.governingLaw) attrs.push(`Governing Law: ${c.governingLaw}`);
      return `[Clause ${c.id}]\n${attrs.join(" | ")}\nText:\n${c.body}`;
    });

  const relatedTerms = bundle.definedTerms.filter((t) => involvedNodeSet.has(t.id));
  const termBlocks = relatedTerms.map(
    (t) =>
      `[DefinedTerm ${t.id} "${t.name}"]\nDefined in: ${t.definedInDocId ?? "None"}\nDefinition: ${t.definition || "(missing)"}`
  );

  const relatedAmendments = bundle.amendments.filter(
    (a) => involvedNodeSet.has(a.fromClauseId) && involvedNodeSet.has(a.targetId)
  );
  const amendBlocks = relatedAmendments.map(
    (a) => `- ${a.fromClauseId} --[${a.kind}]--> ${a.targetId}: ${a.summary}`
  );

  const systemPrompt = [
    "You are a contract redline assistant interpreting a pre-verified structural Trap detected by ClauseGraph's knowledge graph.",
    "STRICT GROUNDING RULES:",
    "1. Rely ONLY on the Trap metadata and exact Clauses/DefinedTerms provided below. Never invent clause numbers, dollar figures, timelines, or document sections that are not explicitly given.",
    "2. The Trap itself is already deterministically proven by the graph; explain its practical impact clearly and propose a concrete negotiation point and redline.",
    "3. Respond with a single JSON object (no markdown prose outside JSON) with exactly these three string keys:",
    '   - "plainEnglishRisk": 1-3 concise sentences explaining the real-world risk.',
    '   - "negotiationTalkingPoint": 1-2 sentences a lawyer or founder can say to the counterparty.',
    '   - "suggestedRedline": exact replacement or clarifying clause wording referencing the involved clause IDs.',
  ].join("\n");

  const userParts = [
    `Detected Trap: ${trap.title}`,
    `Category: ${trap.category} | Severity: ${trap.severity}`,
    `Graph Summary: ${trap.summary}`,
    `Graph Proof Explanation: ${trap.explanation}`,
    trap.metrics ? `Metrics: ${JSON.stringify(trap.metrics)}` : null,
    "",
    "Involved Clauses:",
    clauseBlocks.length > 0 ? clauseBlocks.join("\n\n") : "(No clause text attached)",
    termBlocks.length > 0 ? `\nInvolved Defined Terms:\n${termBlocks.join("\n\n")}` : null,
    amendBlocks.length > 0 ? `\nInvolved Amendments:\n${amendBlocks.join("\n")}` : null,
  ].filter((part): part is string => part !== null);

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userParts.join("\n") },
  ];
}

function collectBalancedJsonObjects(text: string): string[] {
  const results: string[] = [];
  let inString = false;
  let escapeNext = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        results.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }

  return results;
}

function parseAdvisoryJsonPayload(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  const candidates: string[] = [trimmed];

  for (const match of trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    candidates.push(match[1].trim());
  }
  for (const slice of collectBalancedJsonObjects(trimmed)) {
    candidates.push(slice);
  }

  let sawArray = false;
  let sawNonObject = false;
  const seen = new Set<string>();

  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (Array.isArray(parsed)) {
        sawArray = true;
        continue;
      }
      if (!parsed || typeof parsed !== "object") {
        sawNonObject = true;
        continue;
      }
      return parsed as Record<string, unknown>;
    } catch {
      // try next candidate
    }
  }

  if (sawArray || sawNonObject) {
    throw new Error("AI provider JSON response must be an object.");
  }
  throw new Error("AI provider response was not valid JSON.");
}

export function parseAdvisoryResponse(
  raw: string,
  meta: {
    trapId: string;
    model: string;
    providerKind: AdvisoryProviderKind;
    groundedClauseIds: string[];
  }
): TrapAdvisory {
  if (!raw || !raw.trim()) {
    throw new Error("AI provider returned an empty response.");
  }

  const obj = parseAdvisoryJsonPayload(raw);
  const fields = ["plainEnglishRisk", "negotiationTalkingPoint", "suggestedRedline"] as const;
  for (const field of fields) {
    if (typeof obj[field] !== "string" || !obj[field].trim()) {
      throw new Error(`AI provider response is missing required non-empty field "${field}".`);
    }
  }

  return {
    trapId: meta.trapId,
    model: meta.model,
    providerKind: meta.providerKind,
    groundedClauseIds: meta.groundedClauseIds,
    plainEnglishRisk: (obj.plainEnglishRisk as string).trim(),
    negotiationTalkingPoint: (obj.negotiationTalkingPoint as string).trim(),
    suggestedRedline: (obj.suggestedRedline as string).trim(),
    generatedAt: new Date().toISOString(),
  };
}

export function resolveChatCompletionsEndpoint(
  baseUrl: string,
  kind: AdvisoryProviderKind = "custom"
): string {
  const parsed = parseHttpUrlNoCredentials(baseUrl);
  if (parsed && kind === "ollama" && (parsed.pathname === "" || parsed.pathname === "/")) {
    return `${parsed.origin}/v1/chat/completions`;
  }
  const cleaned = baseUrl.trim().replace(/\/+$/, "");
  if (cleaned.endsWith("/chat/completions")) return cleaned;
  return `${cleaned}/chat/completions`;
}

export function resolveProviderEndpoint(
  baseUrl: string,
  kind: AdvisoryProviderKind = "custom"
): string {
  if (kind === "anthropic") {
    const parsed = parseHttpUrlNoCredentials(baseUrl);
    if (parsed && (parsed.pathname === "" || parsed.pathname === "/")) {
      return `${parsed.origin}/v1/messages`;
    }
    const cleaned = baseUrl.trim().replace(/\/+$/, "");
    if (cleaned.endsWith("/messages")) return cleaned;
    return `${cleaned}/messages`;
  }
  return resolveChatCompletionsEndpoint(baseUrl, kind);
}

function extractAnthropicContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const root = payload as Record<string, unknown>;
  const blocks = Array.isArray(root.content) ? root.content : [];
  return blocks
    .map((block) => {
      if (
        block &&
        typeof block === "object" &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string"
      ) {
        return (block as { text: string }).text;
      }
      return "";
    })
    .join("");
}

function extractCompletionContent(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const root = payload as Record<string, unknown>;
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  const content = message?.content;

  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("");
  }
  return "";
}

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { name?: unknown }).name === "AbortError");
}

function formatHttpErrorDetail(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as { error?: { message?: string }; message?: string };
    const msg = parsed.error?.message ?? parsed.message;
    if (typeof msg === "string" && msg.trim()) return msg.trim().slice(0, 240);
  } catch {
    // use plain text
  }
  return trimmed.slice(0, 240);
}

export async function generateTrapAdvisory(
  trap: Trap,
  bundle: ContractBundle,
  config: AdvisoryProviderConfig,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<TrapAdvisory> {
  const urlCheck = validateProviderUrl(config.baseUrl);
  if (!urlCheck.valid || !urlCheck.hostname) {
    throw new Error(urlCheck.error ?? "Invalid provider base URL.");
  }
  const host = urlCheck.hostname;
  const local = Boolean(urlCheck.isLocal);
  const model = config.model.trim();
  if (!model) {
    throw new Error("Provider model name is required.");
  }
  if (!local && !config.apiKey?.trim()) {
    throw new Error(`API key is required for external provider ${host}.`);
  }

  const isAnthropic = config.kind === "anthropic";
  const endpoint = resolveProviderEndpoint(config.baseUrl, config.kind);
  const messages = buildGroundedAdvisoryMessages(trap, bundle);
  const groundedClauseIds = getGroundedClauseIds(trap, bundle);
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 45_000;

  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    options.signal.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (isAnthropic) {
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    if (config.apiKey?.trim()) {
      headers["x-api-key"] = config.apiKey.trim();
    }
  } else if (config.apiKey?.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  const callEndpoint = async (useResponseFormat: boolean): Promise<Response> => {
    const body: Record<string, unknown> = isAnthropic
      ? {
          model,
          max_tokens: 1024,
          temperature: 0.2,
          system: messages[0].content,
          messages: [{ role: "user", content: messages[1].content }],
        }
      : {
          model,
          messages,
          temperature: 0.2,
          ...(useResponseFormat ? { response_format: { type: "json_object" } } : {}),
        };
    return fetchFn(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  };

  try {
    let payload: unknown;
    try {
      let response = await callEndpoint(!isAnthropic);

      // Some OpenAI-compatible or Ollama builds reject response_format; retry once without it on 400/422.
      if (!isAnthropic && (response.status === 400 || response.status === 422)) {
        const firstRaw = await response.text().catch(() => "");
        if (
          !firstRaw ||
          /response_format|json_object|json[\s_-]*mode|structured|unsupported|invalid[\s_-]*param/i.test(
            firstRaw
          )
        ) {
          response = await callEndpoint(false);
        } else {
          const detail = formatHttpErrorDetail(firstRaw);
          throw new Error(`Provider error (HTTP ${response.status})${detail ? `: ${detail}` : ""}`);
        }
      }

      if (!response.ok) {
        const rawErr = await response.text().catch(() => "");
        const detail = formatHttpErrorDetail(rawErr);
        throw new Error(`Provider error (HTTP ${response.status})${detail ? `: ${detail}` : ""}`);
      }

      const bodyText = await response.text();
      try {
        payload = JSON.parse(bodyText) as unknown;
      } catch {
        throw new Error("AI provider returned malformed response payload.");
      }
    } catch (err) {
      if (isAbortError(err)) {
        if (timedOut) {
          throw new Error(`AI request to ${host} timed out after ${Math.round(timeoutMs / 1000)}s.`);
        }
        throw err;
      }
      if (
        err instanceof Error &&
        (err.message.startsWith("Provider error") ||
          err.message.startsWith("AI provider returned malformed"))
      ) {
        throw err;
      }
      if (local) {
        throw new Error(
          config.kind === "ollama"
            ? `Could not reach local Ollama at ${host}. Verify Ollama is running with CORS enabled (e.g. OLLAMA_ORIGINS=* ollama serve).`
            : `Could not reach local provider at ${host}. Verify the local server is running and allows browser requests.`
        );
      }
      throw new Error(
        `Could not reach ${host} from the browser (likely blocked by CORS or wrong Base URL). Use a browser-CORS-enabled endpoint such as Anthropic Claude, OpenRouter, Gemini, OpenAI, or Local Ollama.`
      );
    }

    const content = isAnthropic
      ? extractAnthropicContent(payload)
      : extractCompletionContent(payload);
    return parseAdvisoryResponse(content, {
      trapId: trap.id,
      model,
      providerKind: config.kind,
      groundedClauseIds,
    });
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener("abort", onParentAbort);
  }
}
