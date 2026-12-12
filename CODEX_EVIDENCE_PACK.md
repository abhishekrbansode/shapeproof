# ShapeProof — Codex Evidence Pack

This log tracks every stage of the 8-stage software engineering lifecycle, model/reasoning-effort routing, and verification outputs.

## Lifecycle Log

| Stage | Branch / PR | Commit SHA | Model & Effort | Key Deliverables & Verification |
| :--- | :--- | :--- | :--- | :--- |
| **Setup** | `stage-1-2/spec-architecture` | `5f19881` | Manual + Codex CLI `v0.177.3` | Root `AGENTS.md`, `.codex/config.toml`, `.codex/hooks.json` (`PreToolUse` secret guard with `onFailure: "block"`). |
| **Stage 1–2: Understand & Design** | `stage-1-2/spec-architecture` (PR #1) | `d5b4474` | `gpt-6.2-astra` (`medium`) | `docs/SPEC.md` (3 core capabilities, 4 Studio presets, 6-case threat matrix) & `docs/ARCHITECTURE.md` (monorepo boundaries, pipeline, CLI/CI strategy). Markdown & cross-doc links verified. |
