import { beforeAll, describe, expect, it } from "vitest";
import {
  buildGroundedAdvisoryMessages,
  generateTrapAdvisory,
  getProviderHostname,
  isLocalProviderUrl,
  isProviderConfigured,
  parseAdvisoryResponse,
  resolveChatCompletionsEndpoint,
  resolveProviderEndpoint,
  validateProviderUrl,
} from "../src/core/ai/advisory.ts";
import { DEMO_BUNDLES } from "../src/core/demoBundles.ts";
import { initRelateNode } from "../src/core/relateNode.ts";
import { seedRelateEngine } from "../src/core/seeder.ts";
import { detectTraps } from "../src/core/traps.ts";

beforeAll(() => {
  initRelateNode();
});

describe("Grounded Trap Advisory (Local Ollama + Opt-in BYOK)", () => {
  it("enforces local hostnames, remote HTTPS-only policy, and rejects embedded credentials", () => {
    expect(isLocalProviderUrl("http://localhost:11434/v1")).toBe(true);
    expect(isLocalProviderUrl("http://127.0.0.1:11434/v1")).toBe(true);
    expect(isLocalProviderUrl("http://[::1]:11434/v1")).toBe(true);

    // Adversarial lookalike hostnames, cleartext external URLs, userinfo, non-http schemes
    expect(isLocalProviderUrl("https://localhost.evil.com/v1")).toBe(false);
    expect(isLocalProviderUrl("http://127.0.0.1.evil.com/v1")).toBe(false);
    expect(isLocalProviderUrl("file://localhost/v1")).toBe(false);
    expect(isLocalProviderUrl("not a url")).toBe(false);
    expect(getProviderHostname("http://user:pass@localhost:11434/v1")).toBeNull();

    expect(validateProviderUrl("http://api.openai.com/v1").valid).toBe(false);
    expect(validateProviderUrl("http://api.openai.com/v1").error).toMatch(/https:\/\//i);
    expect(validateProviderUrl("https://api.openai.com/v1").valid).toBe(true);

    expect(
      isProviderConfigured({
        kind: "openai",
        baseUrl: "http://api.openai.com/v1",
        model: "gpt-4o-mini",
        apiKey: "sk-test",
      })
    ).toBe(false);

    expect(
      isProviderConfigured({
        kind: "ollama",
        baseUrl: "http://localhost:11434",
        model: "llama3.2",
      })
    ).toBe(true);

    expect(resolveChatCompletionsEndpoint("http://localhost:11434", "ollama")).toBe(
      "http://localhost:11434/v1/chat/completions"
    );
    expect(
      resolveChatCompletionsEndpoint(
        "https://generativelanguage.googleapis.com/v1beta/openai/",
        "gemini"
      )
    ).toBe("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");

    expect(resolveProviderEndpoint("https://api.anthropic.com", "anthropic")).toBe(
      "https://api.anthropic.com/v1/messages"
    );
    expect(resolveProviderEndpoint("https://api.anthropic.com/v1", "anthropic")).toBe(
      "https://api.anthropic.com/v1/messages"
    );
    expect(
      resolveProviderEndpoint("https://api.anthropic.com/v1/messages", "anthropic")
    ).toBe("https://api.anthropic.com/v1/messages");
  });

  it("includes ONLY involved clauses, DefinedTerms, and Amendments without leaking unrelated bundle text", () => {
    const bundle = DEMO_BUNDLES[0].build();
    const engine = seedRelateEngine(bundle);
    let traps;
    try {
      traps = detectTraps(engine, bundle);
    } finally {
      engine.dispose();
    }

    const clashTrap = traps.find((t) => t.id === "CLASH-MSA-4.2-ADD1-3.1");
    expect(clashTrap).toBeDefined();
    const clashPrompt = buildGroundedAdvisoryMessages(clashTrap!, bundle)[1].content;
    expect(clashPrompt).toContain("[Clause MSA-4.2]");
    expect(clashPrompt).toContain("[Clause ADD1-3.1]");
    expect(clashPrompt).toContain("Uncapped ($0)");
    expect(clashPrompt).not.toContain("[Clause DPA-3.2]");
    expect(clashPrompt).not.toContain("[Clause MSA-9.1]");
    expect(clashPrompt).not.toContain("SUPER_CAP_CLAIM");

    const shadowTrap = traps.find((t) => t.category === "SHADOW_DEFINITION_OVERRIDE");
    expect(shadowTrap).toBeDefined();
    const shadowPrompt = buildGroundedAdvisoryMessages(shadowTrap!, bundle)[1].content;
    expect(shadowPrompt).toContain("Involved Defined Terms:");
    expect(shadowPrompt).toContain("Involved Amendments:");
    expect(shadowPrompt).not.toContain("[Clause SOW-2026-5.1]");
  });

  it("parses plain, fenced, and prose-wrapped JSON objects with curly braces in prose, rejecting arrays and invalid outputs", () => {
    const plain = parseAdvisoryResponse(
      JSON.stringify({
        plainEnglishRisk: "Addendum uncapped liability overrides the $100k MSA cap.",
        negotiationTalkingPoint: "Restate the $100k cap on Enterprise tiers.",
        suggestedRedline: "Section 3.1 of ADD1 shall be subject to the aggregate cap in MSA 4.2.",
      }),
      {
        trapId: "CLASH-MSA-4.2-ADD1-3.1",
        model: "llama3.2",
        providerKind: "ollama",
        groundedClauseIds: ["MSA-4.2", "ADD1-3.1"],
      }
    );
    expect(plain.plainEnglishRisk).toContain("$100k");

    const proseWrapped = parseAdvisoryResponse(
      'Note for {MSA-4.2}: {"plainEnglishRisk": "Risk {quoted}", "negotiationTalkingPoint": "Point", "suggestedRedline": "Redline"} (done)',
      {
        trapId: "T1",
        model: "llama3.2",
        providerKind: "ollama",
        groundedClauseIds: ["C1"],
      }
    );
    expect(proseWrapped.plainEnglishRisk).toBe("Risk {quoted}");

    const fenced = parseAdvisoryResponse(
      "```json\n" +
        JSON.stringify({
          plainEnglishRisk: "Risk",
          negotiationTalkingPoint: "Point",
          suggestedRedline: "Redline",
        }) +
        "\n```",
      {
        trapId: "T1",
        model: "gpt-4o-mini",
        providerKind: "openai",
        groundedClauseIds: ["C1"],
      }
    );
    expect(fenced.suggestedRedline).toBe("Redline");

    expect(() =>
      parseAdvisoryResponse('["not", "an", "object"]', {
        trapId: "T1",
        model: "m",
        providerKind: "ollama",
        groundedClauseIds: [],
      })
    ).toThrow(/must be an object/);

    expect(() =>
      parseAdvisoryResponse("   ", {
        trapId: "T1",
        model: "m",
        providerKind: "ollama",
        groundedClauseIds: [],
      })
    ).toThrow(/empty response/);
  });

  it("handles retries, headers, timeouts during body reads, malformed responses, and CORS hints", async () => {
    const bundle = DEMO_BUNDLES[0].build();
    const engine = seedRelateEngine(bundle);
    const trap = (() => {
      try {
        return detectTraps(engine, bundle)[0];
      } finally {
        engine.dispose();
      }
    })();

    // 1. 422 JSON mode error -> retry without response_format -> array-typed content parts
    let callCount = 0;
    const retryFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      callCount += 1;
      expect(String(url)).toBe("http://localhost:11434/v1/chat/completions");
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBeUndefined();
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (callCount === 1) {
        expect(body.response_format).toEqual({ type: "json_object" });
        return new Response(
          JSON.stringify({ error: { message: "json mode is not supported" } }),
          { status: 422 }
        );
      }
      expect(body.response_format).toBeUndefined();
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  {
                    type: "text",
                    text: JSON.stringify({
                      plainEnglishRisk: "Validated risk",
                      negotiationTalkingPoint: "Validated point",
                      suggestedRedline: "Validated redline",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const advisory = await generateTrapAdvisory(
      trap,
      bundle,
      {
        kind: "ollama",
        baseUrl: "http://localhost:11434",
        model: "llama3.2",
      },
      { fetchImpl: retryFetch }
    );
    expect(callCount).toBe(2);
    expect(advisory.plainEnglishRisk).toBe("Validated risk");

    // 2. HTTP 400 unrelated to response_format fails cleanly with unwrapped detail
    const badModelFetch = (async () =>
      new Response(JSON.stringify({ error: { message: "Model not found" } }), {
        status: 400,
      })) as typeof fetch;
    await expect(
      generateTrapAdvisory(
        trap,
        bundle,
        {
          kind: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "bad-model",
          apiKey: "sk-test",
        },
        { fetchImpl: badModelFetch }
      )
    ).rejects.toThrow(/HTTP 400\): Model not found/);

    // 3. Timeout during response.text() body read surfaces clear timeout message
    const slowBodyFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      return {
        ok: true,
        status: 200,
        text: () =>
          new Promise<string>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("Aborted", "AbortError"));
            });
          }),
      } as unknown as Response;
    }) as typeof fetch;

    await expect(
      generateTrapAdvisory(
        trap,
        bundle,
        {
          kind: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
          apiKey: "sk-test",
        },
        { fetchImpl: slowBodyFetch, timeoutMs: 25 }
      )
    ).rejects.toThrow(/timed out/);

    // 4. Localhost network error -> CORS hint
    const networkErrFetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    await expect(
      generateTrapAdvisory(
        trap,
        bundle,
        {
          kind: "ollama",
          baseUrl: "http://localhost:11434/v1",
          model: "llama3.2",
        },
        { fetchImpl: networkErrFetch }
      )
    ).rejects.toThrow(/OLLAMA_ORIGINS/);

    // 5. External network error -> browser CORS / Base URL hint (includes Anthropic)
    await expect(
      generateTrapAdvisory(
        trap,
        bundle,
        {
          kind: "custom",
          baseUrl: "https://custom.example.com/v1",
          model: "test-model",
          apiKey: "sk-test",
        },
        { fetchImpl: networkErrFetch }
      )
    ).rejects.toThrow(/Anthropic Claude.*blocked by CORS|blocked by CORS.*Anthropic Claude/);

    // Non-Ollama localhost network error must NOT assume Ollama specifically
    await expect(
      generateTrapAdvisory(
        trap,
        bundle,
        {
          kind: "anthropic",
          baseUrl: "http://localhost:8080/v1",
          model: "claude-sonnet-4-5",
        },
        { fetchImpl: networkErrFetch }
      )
    ).rejects.toThrow(/Verify the local server is running/);

    // 6. Native Anthropic Claude Messages API headers, body, and content parsing
    const anthropicFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBeUndefined();
      expect(headers["x-api-key"]).toBe("sk-ant-test");
      expect(headers["anthropic-version"]).toBe("2023-06-01");
      expect(headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.model).toBe("claude-sonnet-4-5");
      expect(body.max_tokens).toBe(1024);
      expect(typeof body.system).toBe("string");
      expect(Array.isArray(body.messages)).toBe(true);
      expect(body.response_format).toBeUndefined();

      return new Response(
        JSON.stringify({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                plainEnglishRisk: "Claude risk assessment",
                negotiationTalkingPoint: "Claude talking point",
                suggestedRedline: "Claude redline",
              }),
            },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const claudeResult = await generateTrapAdvisory(
      trap,
      bundle,
      {
        kind: "anthropic",
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-4-5",
        apiKey: "sk-ant-test",
      },
      { fetchImpl: anthropicFetch }
    );
    expect(claudeResult.plainEnglishRisk).toBe("Claude risk assessment");
    expect(claudeResult.providerKind).toBe("anthropic");

    // 7. Anthropic JSON error envelope (without API key on localhost proxy)
    expect(
      isProviderConfigured({
        kind: "anthropic",
        baseUrl: "http://localhost:8080/v1",
        model: "claude-sonnet-4-5",
      })
    ).toBe(true);

    const anthropicErrFetch = (async () =>
      new Response(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "invalid x-api-key" },
        }),
        { status: 401 }
      )) as typeof fetch;
    await expect(
      generateTrapAdvisory(
        trap,
        bundle,
        {
          kind: "anthropic",
          baseUrl: "https://api.anthropic.com/v1",
          model: "claude-sonnet-4-5",
          apiKey: "sk-ant-bad",
        },
        { fetchImpl: anthropicErrFetch }
      )
    ).rejects.toThrow(/HTTP 401\): invalid x-api-key/);
  });
});
