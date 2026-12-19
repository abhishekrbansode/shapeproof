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

| **Stage 8: Test, Review & Automate** | `stage-8/test-review-automate` (PR #7) | `a234ef3`..`HEAD` | `gpt-6-luna` (`medium`) + `gpt-6.2-astra` (`high`) | Cleared `npm audit` (0 vulns), strict ESLint 10, RED->GREEN core/CLI/Studio fixes, 320-case seeded property tests, `.agents/skills/shapeproof-audit/SKILL.md`, `.github/workflows/ci.yml`, and full `codex review --base main` + 5 follow-up fixes. 134/134 tests green. |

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

## Stage 8 — Test, Review & Automate
- **Branch / PR:** `stage-8/test-review-automate` (PR #7)
- **Model & Reasoning-Effort Routing:**
  - `gpt-6-luna` (`medium`): ESLint 10 config (`01a28747-2e36-7690-80aa-993bd9209108`, 23,954 tok), `shapeproof-audit` skill & CI (`01a28773-f28e-7ed2-a367-f7a3dca264bb`, 26,058 tok; `01a2877c-a4e7-77d1-aa50-78ede009da24`, 15,199 tok).
  - `gpt-6.2-astra` (`high`): Read-only audit (`01a2874c-20ce-7731-9ee5-821a1c31894d`, 129,769 tok), RED/GREEN core (`01a28758-c177-77c3-9221-1bfd0ec754bd`, 26,325 tok; `01a2875a-fea2-7d33-8197-d0df2d7c7d4a`, 37,205 tok), RED/GREEN CLI+Studio (`01a28762-a29b-7aa1-9a0f-4aa32293097b`, 26,622 tok; `01a28768-8f9e-7311-aff3-607ef119104b`, 48,339 tok), 320-case property suite (`01a2876d-64f8-7c52-b940-5796b5eeecb5`, 40,483 tok), full `codex review --base main` (`01a288cd-7106-7bf0-936b-196cadc678a9`), and 5 review-finding fixes (`01a288d6-4daf-7561-8c7a-80231e2a68c7`, 40,303 tok).
- **Verification:** `npm audit --audit-level=moderate` (0 vulns), `npm run lint` (0 errors), `npm run typecheck`, `npm run build`, `npm run test` (134/134 passed across 9 files), and Ubuntu GitHub Actions CI + built-CLI smoke gate (exit 0/1/1 replay/2 invalid consumer).

## Ship — Live GitHub Pages & Submission README
- **Branch / PR:** `ship/pages-and-readme` (PR #8)
- **Codex Session ID:** `01a288e2-2e24-7c02-a69b-b6a3ba145f8f` (`gpt-6-luna`, `medium`, `15,860` tok)
- **What Changed:** Added `.github/workflows/pages.yml` (Node 22 build + `actions/deploy-pages@v4` for `apps/web/dist`) and replaced the stub `README.md` with the live Studio link, CLI quickstart, 3 core capabilities, 4 built-in incidents, and doc links.
- **Verification:** `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build`, and `npm run test` (134/134 passed across 9 files).

## Polish Sprint 1 — Studio Incident-to-Fix Workbench
- **Branch / PR:** `polish/studio-workbench` (PR #9)
- **Codex Session ID:** `01a28982-b56e-70c2-8529-ab6f6237e39c` (`gpt-6-luna`, `medium`, `31,668` tok)
- **What Changed:** Upgraded `apps/web` with header subtitle, 1-line incident summaries for all 4 presets, one-click `Test Repaired Payload` / `Restore Incident` toggle, prominent Repair Kit with before/after context, client-side `Export JSON` and `Export Markdown` downloads, copyable CLI/CI gate command strip, and 6 new Vitest tests.
- **Verification:** `npm run lint`, `npm run typecheck`, `npm run build`, and `npm run test` (140/140 passed across 10 files).

## Polish Sprint 2 — Visual README & Codex Proof
- **Branch / PR:** `polish/readme-proof` (PR #10)
- **Codex Session ID:** `01a28992-175e-7c02-9085-4742db6cdb2c` (`gpt-6-luna`, `medium`, `19,726` tok)
- **What Changed:** Added `docs/studio-workbench.png` embedded under the live Studio link in `README.md`, authentic built-CLI `check` (exit `1`) + `replay` terminal output, and a concise **Built with Codex** summary linking to `.agents/skills/shapeproof-audit/SKILL.md` and `CODEX_EVIDENCE_PACK.md`.
- **Verification:** `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test` (140/140 passed across 10 files), and `git diff --check`.

## Upgrade 1 — Scheduled Contract Audit Workflow
- **Branch / PR:** `automate/scheduled-audit` (PR #11)
- **Codex Session ID:** `01a28c6f-0af1-7f90-8037-d4df1e2417b8` (`gpt-6-luna`, `medium`, `14,082` tok)
- **What Changed:** Added `.github/workflows/scheduled-audit.yml` (weekly `cron: '0 9 * * 1'` + `workflow_dispatch`, minimal `contents: read` permissions) running the built Node 22 CLI to generate Markdown + SARIF 2.1.0 audit reports, verify byte-for-byte replay determinism, and upload `scheduled-audit-reports` artifacts.
- **Verification:** `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test` (140/140 passed across 10 files), and local CLI report/replay smoke verification.

## Polish Sprint 3 — Interactive Contract Blast-Radius Graph
- **Branch / PR:** `polish/blast-radius-graph` (PR #12)
- **Codex Session ID:** `01a28c91-dab6-7a13-bdc2-24f221469084` (`gpt-6.2-sol`, `medium`, `64,983` tok)
- **What Changed:** Added zero-dependency interactive SVG Contract Blast-Radius Graph (`apps/web/src/BlastRadiusGraph.tsx`) at the top of the Studio Analysis panel with 3-column Bézier flow paths, click/keyboard node inspection, animated red-to-green repair transitions, and 7 new Vitest tests.
- **Verification:** `npm run lint`, `npm run typecheck`, `npm run build`, `npm run test` (147/147 passed across 11 files), and headless Chrome verification at 800px and 1440px.
