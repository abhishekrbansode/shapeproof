# ShapeProof — Codex Evidence Pack

This log tracks every stage of the 8-stage software engineering lifecycle, model/reasoning-effort routing, and verification outputs.

## Lifecycle Log

| Stage | Branch / PR | Commit SHA | Model & Effort | Key Deliverables & Verification |
| :--- | :--- | :--- | :--- | :--- |
| **Setup** | `stage-1-2/spec-architecture` | `5f19881` | Manual + Codex CLI `v0.177.3` | Root `AGENTS.md`, `.codex/config.toml`, `.codex/hooks.json` (`PreToolUse` secret guard with `onFailure: "block"`). |
| **Stage 1–2: Understand & Design** | `stage-1-2/spec-architecture` (PR #1) | `d5b4474` | `gpt-6.2-astra` (`medium`) | `docs/SPEC.md` (3 core capabilities, 4 Studio presets, 6-case threat matrix) & `docs/ARCHITECTURE.md` (monorepo boundaries, pipeline, CLI/CI strategy). Markdown & cross-doc links verified. |
| **Stage 3: Scaffold** | `stage-3/monorepo-scaffold` (PR #2) | `ca02010` | `gpt-6-luna` (`medium`) | npm workspaces for core, CLI and web; core smoke test; strict shared TypeScript config. `npm install`, `npm run typecheck`, `npm run test` (1 passed), and `npm run build` all completed successfully. Install reported 6 audit findings (3 moderate, 1 high, 2 critical). |
| **Stage 4: Core Diff Engine** | `stage-4/core-diff-engine` (PR #3) | `eebd8b2` | `gpt-6.2-astra` (`high`) | Zero-dependency semantic diff engine in `packages/core/src/` (`diff.ts`, `infer.ts`, `pointer.ts`, `profiles.ts`, `report.ts`, `schema.ts`). `npm run typecheck`, `npm run test` (34 passed, incl. 6 threat-matrix cases, 4 Studio incidents, and 256-case union oracle), and `npm run build` all green. 10/10 serialized reports matched byte-for-byte between Node 22 and JavaScriptCore. |
