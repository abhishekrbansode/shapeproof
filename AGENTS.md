# ShapeProof — Repository Agent Guidelines

## Project Overview
ShapeProof is a deterministic, zero-backend TypeScript monorepo (`packages/core`, `packages/cli`, `apps/web`) for detecting breaking API & webhook contract drift, evaluating consumer impact, and synthesizing Zod validation guards and Vitest regression tests.

## Engineering Discipline
1. **No giant commits.** Work on dedicated stage branches (`stage-N/...`) and merge via Pull Requests.
2. **Deterministic core.** `packages/core` must remain pure TypeScript with zero network calls, zero native binaries, and identical behavior in Node 22 and modern browsers.
3. **Failing-test-first debugging.** Every bug fix must add a failing regression test before the minimal fix commit.
4. **Verification before commit.** Run lint, typecheck, and tests before declaring any task complete.

## Model & Reasoning-Effort Routing
- **`gpt-6-luna` (low/medium):** Scaffolding, fixtures, formatting, boilerplate, docs polish.
- **`gpt-6.2-sol` (medium):** Core feature implementation, CLI commands, React studio UI.
- **`gpt-6.2-astra` (medium/high):** Architecture specs, adversarial edge-case design, hard debugging, pre-merge reviews.

## Evidence Logging
Every stage PR must update `CODEX_EVIDENCE_PACK.md` with the stage, branch/PR, commit SHA, model + reasoning effort used, and verification command results.
