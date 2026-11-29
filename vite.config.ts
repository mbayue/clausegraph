import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * `@huggingface/transformers` resolves ORT WASM binaries from jsDelivr CDN when
 * `wasmPaths` is unset, so the >25 MiB bundled `ort-wasm-*.wasm` emitted via
 * static `new URL(..., import.meta.url)` is unused dead weight in dist/ and
 * would exceed Cloudflare Pages' 25 MiB per-file limit.
 */
function omitUnusedOrtWasmPlugin(): Plugin {
  return {
    name: "omit-unused-ort-wasm",
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/^assets\/ort-wasm-.*\.wasm$/.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), omitUnusedOrtWasmPlugin()],
  optimizeDeps: {
    exclude: ["@relate/relate-wasm"],
  },
  build: {
    target: "es2022",
  },
});
