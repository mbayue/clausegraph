# Coding Standards (Code Review Reference)

Read during code review (`AGENTS.md` feature completion loop). Mechanical rules (`src/core/` import boundaries, WCAG low-contrast text classes, `overflow-y-auto` + `items-center`) are enforced automatically by `tests/regression.test.ts` and do not need manual checking.

## Optional AI Security & Parsing (`src/core/ai/`, `src/web/components/AiSettingsModal.tsx`)
- **Transport security & URL credentials:** Require `https://` for external BYOK endpoints (allowing `http://` only for strict `localhost`, `127.0.0.1`, `::1`, or `[::1]` hostnames) and reject URLs with embedded `username` or `password` credentials.
- **LLM JSON extraction & Ollama normalization:** Parse structured responses via balanced-brace scanning that skips string literals (models often put `{...}` in preambles), and normalize bare Ollama origins (such as `http://localhost:11434`) to `/v1/chat/completions`.

## Accessibility & Component Polish (`src/web/`)
- **Modals & timers:** Set `noValidate` on modal forms that render custom inline validation; trap `Tab` focus inside `role="dialog" aria-modal="true"`; guard focus restoration with a `wasOpenRef` check so initial mount with `open={false}` never steals focus; clear transient UI/clipboard timers via refs on unmount.
- **Custom dropdowns (`<CustomSelect />`):** Portal `<ul role="listbox">` to `document.body` (checking both trigger and list refs on outside `pointerdown`) so modal scrolling never clips menus; clamp `left` and `maxWidth` to `window.innerWidth`; avoid setting `tabIndex` on `<ul>` and prevent `mousedown` default so scrollbar/padding clicks keep `Escape` focus on the combobox.
- **Responsive grids:** Use `@container` queries (e.g., `@lg:grid-cols-2`) on resizable panes rather than viewport `md:` breakpoints so sidebars do not crush cards at desktop widths.

## React, IndexedDB & Relate WASM Lifecycle
- **React `<StrictMode>` & async hydration:** Capture stored IDs before mount effects and gate persistence writes until IndexedDB hydration finishes; keep state updaters pure (never nest `setState` or async storage calls inside an updater); persist user-initiated preference writes separately from offline/failure fallbacks so transient errors do not overwrite user settings.
- **Actionable errors:** Surface async failures (file upload, parsing, storage, WASM execution) in the UI with a concrete next step rather than swallowing them silently (except documented best-effort caches).
- **IndexedDB:** Always close `IDBDatabase` in `finally`; attach `tx.onabort` alongside `tx.onerror`; validate or normalize stored records before feeding `seedRelateEngine` or vector search. For versioned multi-schema stores (such as `src/web/bundleStore.ts`), also handle `req.onblocked` and `db.onversionchange` so schema upgrades across tabs do not stall.
- **`RelateEngine` WASM:** Call `engine.dispose()` (`RelateDb.free()`) when discarding engines or inside `useEffect` cleanups, and use `$param` bindings in internal Cypher queries rather than manual string interpolation.
