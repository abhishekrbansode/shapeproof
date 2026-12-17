# ShapeProof — Codex Evidence Pack

This log tracks every stage of the 8-stage software engineering lifecycle, model/reasoning-effort routing, and verification outputs.

## Lifecycle Log

| Stage | Branch / PR | Commit SHA | Model & Effort | Key Deliverables & Verification |
| :--- | :--- | :--- | :--- | :--- |
| **Setup** | `stage-1-2/spec-architecture` | `5f19881` | Manual + Codex CLI `v0.177.3` | Root `AGENTS.md`, `.codex/config.toml`, `.codex/hooks.json` (`PreToolUse` secret guard with `onFailure: "block"`). |
| **Stage 1–2: Understand & Design** | `stage-1-2/spec-architecture` (PR #1) | `d5b4474` | `gpt-6.2-astra` (`medium`) | `docs/SPEC.md` (3 core capabilities, 4 Studio presets, 6-case threat matrix) & `docs/ARCHITECTURE.md` (monorepo boundaries, pipeline, CLI/CI strategy). Markdown & cross-doc links verified. |
| **Stage 3: Scaffold** | `stage-3/monorepo-scaffold` (PR #2) | `ca02010` | `gpt-6-luna` (`medium`) | npm workspaces for core, CLI and web; core smoke test; strict shared TypeScript config. `npm install`, `npm run typecheck`, `npm run test` (1 passed), and `npm run build` all completed successfully. Install reported 6 audit findings (3 moderate, 1 high, 2 critical). |
| **Stage 4: Core Diff Engine** | `stage-4/core-diff-engine` (PR #3) | `eebd8b2` | `gpt-6.2-astra` (`high`) | Zero-dependency semantic diff engine in `packages/core/src/` (`diff.ts`, `infer.ts`, `pointer.ts`, `profiles.ts`, `report.ts`, `schema.ts`). `npm run typecheck`, `npm run test` (34 passed, incl. 6 threat-matrix cases, 4 Studio incidents, and 256-case union oracle), and `npm run build` all green. 10/10 serialized reports matched byte-for-byte between Node 22 and JavaScriptCore. |
| **Stage 5: Consumer Impact Simulator & Fix Synthesizer** | `stage-5/consumer-impact-and-synthesizer` (PR #4) | `273e511` | `gpt-6.2-sol` (`medium`) | Consumer Impact Simulator (`rules.ts`, `consumers.ts`, `schema-impact.ts`), Instant Fix Synthesizer (`synthesize.ts`), unified `analyzeContracts()` pipeline (`analyze.ts`), and 4 incident presets (`presets.ts`). `npm run typecheck`, `npm run test` (55 passed across 5 test files), and `npm run build` all green. All 8 generated TypeScript snippets passed strict `tsc`; 4/4 preset reports matched byte-for-byte between Node 22 and JavaScriptCore. |
| **Stage 6: ShapeProof CLI** | `stage-6/cli-adapter` (PR #5) | `efea195` | `gpt-6.2-sol` (`medium`) | Node 22 zero-dependency CLI in `packages/cli/src/` (`index.ts`, `arguments.ts`, `inputs.ts`, `init.ts`, `render.ts`) implementing `diff`, `check`, `init`, and `replay` with Markdown/JSON/SARIF 2.1.0 reporters, stdin support, versioned replay bundles, and strict 0/1/2 exit-code precedence. `npm run typecheck`, `npm run build`, and `npm run test` (88 passed across 6 test files, incl. 33 built-CLI E2E tests) all green. |

## Stage 7 — ShapeProof Studio (Build: `apps/web`)
- **Branch / PR:** `stage-7/web-studio` (PR #6)
- **Commit:** `e556715`
- **Codex Session ID:** `01a283ef-2046-7853-b95e-4b127f31be06`
- **Model & Reasoning Effort:** `gpt-6.2-sol` (`medium`)
- **Tokens Used:** `53,950`
- **What Changed:** Built zero-dependency ShapeProof Studio SPA with all 4 incident presets, off-thread ES module Web Worker (`apps/web/src/worker.ts`) with stale-response protection, Findings table, Blast Radius meter & consumer impact, copyable Zod/Vitest fixes, Unicode-safe `#v1=` Base64URL sharing with 32 KiB limit, and GitHub Pages `/shapeproof/` subpath config.
- **Verification:**
  - `npm run build` — passed (`index.html` 0.27 kB gzip, CSS 2.19 kB gzip, main JS 50.17 kB gzip, worker 9.24 kB gzip)
  - `npm run typecheck` — passed across all workspaces
  - `npm run test` — 107/107 passed (8 test files, including 19 new Studio tests)
  - Local Chrome preview at `http://127.0.0.1:4173/shapeproof/` — verified instant Preset 1 analysis, Web Worker execution, and `#v1=` Share Link round-trip
