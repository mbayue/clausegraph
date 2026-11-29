import fs from "node:fs";
import path from "node:path";
import { DEMO_BUNDLES } from "../core/demoBundles.ts";
import { extractWordText } from "../core/docxExtract.ts";
import { parseContractBundle, type RawDocumentInput } from "../core/parser.ts";
import { extractPdfText } from "../core/pdfExtract.ts";
import { initRelateNode } from "../core/relateNode.ts";
import { bundleToCypherScript, seedRelateEngine } from "../core/seeder.ts";
import { detectTraps } from "../core/traps.ts";
import type { ContractBundle } from "../core/types.ts";

const COLORS = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
};

function printHelp(): void {
  console.log(`
${COLORS.bold}ClauseGraph CLI${COLORS.reset} — Local-first Contract Contradiction Detective (Relate by Neo4j)

Usage:
  npm run cli -- analyze <dir-or-files...>     Parse .md/.txt/.pdf/.docx contracts & run 5-trap suite
  npm run cli -- analyze --demo <acme|founder> Run 5-trap suite on a built-in demo bundle
  npm run cli -- export <dir-or-files...> --out <dir>
                                               Export bundle.json + seed.cypher (for browser & relate serve)
  npm run cli -- query <bundle.json|--demo acme> "<cypher>"
                                               Run live Cypher against a Contract Bundle in Relate WASM
`);
}

async function loadInputsFromPaths(targets: string[]): Promise<RawDocumentInput[]> {
  const files: string[] = [];
  for (const target of targets) {
    const abs = path.resolve(target);
    if (!fs.existsSync(abs)) {
      throw new Error(`Path not found: ${target}`);
    }
    const stat = fs.statSync(abs);
    if (stat.isDirectory()) {
      const entries = fs.readdirSync(abs).sort();
      for (const e of entries) {
        if (/\.(md|txt|pdf|docx|doc)$/i.test(e)) {
          files.push(path.join(abs, e));
        }
      }
    } else {
      files.push(abs);
    }
  }

  const inputs: RawDocumentInput[] = [];
  for (const file of files) {
    const filename = path.basename(file);
    let content: string;
    if (/\.pdf$/i.test(filename)) {
      const bytes = new Uint8Array(fs.readFileSync(file));
      content = await extractPdfText(bytes);
    } else if (/\.docx?$/i.test(filename)) {
      const bytes = new Uint8Array(fs.readFileSync(file));
      content = await extractWordText(bytes, filename);
    } else {
      content = fs.readFileSync(file, "utf8");
    }
    inputs.push({ filename, content });
  }
  return inputs;
}

function getDemoBundle(key: string): ContractBundle {
  const lower = key.toLowerCase();
  const found =
    DEMO_BUNDLES.find((b) => b.id.includes(lower) || b.name.toLowerCase().includes(lower)) ??
    DEMO_BUNDLES[0];
  return found.build();
}

async function resolveBundle(args: string[]): Promise<ContractBundle> {
  const demoIdx = args.indexOf("--demo");
  if (demoIdx !== -1) {
    return getDemoBundle(args[demoIdx + 1] ?? "acme");
  }
  const fileArgs = args.filter((a, idx) => !a.startsWith("--") && args[idx - 1] !== "--out");
  if (fileArgs.length === 1 && fileArgs[0].endsWith(".json")) {
    return JSON.parse(fs.readFileSync(path.resolve(fileArgs[0]), "utf8")) as ContractBundle;
  }
  if (fileArgs.length === 0) {
    throw new Error("Provide at least one file/directory or --demo <acme|founder>.");
  }
  const inputs = await loadInputsFromPaths(fileArgs);
  return parseContractBundle(inputs, {
    id: "cli-bundle",
    name: path.basename(path.resolve(fileArgs[0])),
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  initRelateNode();

  if (cmd === "analyze") {
    const bundle = await resolveBundle(args.slice(1));
    const t0 = performance.now();
    const engine = seedRelateEngine(bundle);
    const traps = detectTraps(engine, bundle);
    const ms = Math.round((performance.now() - t0) * 10) / 10;

    console.log(
      `\n${COLORS.bold}ClauseGraph Report — ${bundle.name}${COLORS.reset} ${COLORS.dim}(${bundle.documents.length} docs, ${bundle.clauses.length} clauses · ${ms}ms in Relate WASM)${COLORS.reset}\n`
    );

    if (traps.length === 0) {
      console.log(`${COLORS.green}✓ No traps detected across the Contract Bundle.${COLORS.reset}`);
      return;
    }

    for (const t of traps) {
      const sevColor =
        t.severity === "CRITICAL"
          ? COLORS.red
          : t.severity === "HIGH"
            ? COLORS.yellow
            : COLORS.cyan;
      console.log(`${sevColor}[${t.severity}]${COLORS.reset} ${COLORS.bold}${t.title}${COLORS.reset}`);
      console.log(`  ${t.summary}`);
      console.log(`  ${COLORS.dim}Clauses: ${t.involvedClauseIds.join(" -> ")}${COLORS.reset}\n`);
    }

    const critCount = traps.filter((t) => t.severity === "CRITICAL").length;
    console.log(
      `${COLORS.bold}Summary:${COLORS.reset} ${traps.length} trap(s) found (${critCount} CRITICAL).`
    );
    return;
  }

  if (cmd === "export") {
    const subArgs = args.slice(1);
    const outIdx = subArgs.indexOf("--out");
    const outDir = path.resolve(outIdx !== -1 && subArgs[outIdx + 1] ? subArgs[outIdx + 1] : "clausegraph-export");
    const bundle = await resolveBundle(subArgs);

    fs.mkdirSync(outDir, { recursive: true });
    const jsonPath = path.join(outDir, "bundle.json");
    const cypherPath = path.join(outDir, "seed.cypher");

    fs.writeFileSync(jsonPath, JSON.stringify(bundle, null, 2), "utf8");
    fs.writeFileSync(cypherPath, bundleToCypherScript(bundle), "utf8");

    console.log(`${COLORS.green}✓ Exported Contract Bundle to ${outDir}${COLORS.reset}`);
    console.log(`  - ${jsonPath} (drag-and-drop into ClauseGraph Web Workbench)`);
    console.log(`  - ${cypherPath} (load into 'relate serve' for AI agent MCP workflows)`);
    return;
  }

  if (cmd === "query") {
    const subArgs = args.slice(1);
    const cypher = subArgs[subArgs.length - 1];
    const bundle = await resolveBundle(subArgs.slice(0, -1));
    const engine = seedRelateEngine(bundle);
    const { envelope, rendered } = engine.executeAndRender(cypher);
    if (envelope.error) {
      console.error(`${COLORS.red}Cypher Error:${COLORS.reset} ${envelope.error}`);
      process.exitCode = 1;
      return;
    }
    if (rendered.text) {
      console.log(rendered.text);
    } else {
      console.log(JSON.stringify(envelope.rows ?? [], null, 2));
    }
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`${COLORS.red}Error:${COLORS.reset} ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
