# ShapeProof

Deterministic API and webhook contract drift detection, consumer impact analysis, and executable fixes.

**[Open ShapeProof Studio](https://abhishekrbansode.github.io/shapeproof/)**

![ShapeProof Studio workbench](docs/studio-workbench.png)

ShapeProof compares what an API or webhook produced before and after a change, identifies breaking output changes, and checks which consumers are affected. Analysis runs locally in the browser or CLI.

## Three core capabilities

- **Semantic contract diff:** identify breaking and safe changes with stable JSON Pointers.
- **Consumer impact simulation:** evaluate named consumer rules against both payloads and measure regressions.
- **Fix synthesis:** generate Zod guards and Vitest regression tests from consumer contracts.

## CLI quickstart

Requires Node.js 22 or newer. Install dependencies and build the CLI from the repository root:

```sh
npm ci
npm run build
```

Create sample config and payloads, then compare, gate, and replay a saved check:

```sh
npx shapeproof init
npx shapeproof diff baseline.json candidate.json
npx shapeproof check
npx shapeproof check --write-bundle replay.json
npx shapeproof replay replay.json
```

`check` reads `shapeproof.config.json` when present; pass payload paths directly or configure them there. Exit codes: **0** passing analysis or successful init, **1** breaking change or newly failing consumer rule, **2** usage, input, I/O, or incomplete-analysis error.

Run the built CLI against a breaking change and replay the saved check:

```text
$ shapeproof check baseline.json candidate.json --write-bundle replay.json
# ShapeProof report
**Verdict:** breaking
**Release gate:** failed
| breaking | type-changed | /0/id | integer | string |
$ echo $?
1
$ shapeproof replay replay.json
# ShapeProof report
**Verdict:** breaking
**Release gate:** failed
| breaking | type-changed | /0/id | integer | string |
```

## Built-in Studio incidents

1. Payment webhook amount integer-to-string coercion and currency becoming null.
2. Auth token `org_id` becoming nullable.
3. Orders pagination changing from an array to a cursor object.
4. Recursive schema reference cycle with union narrowing.

## Monorepo

- `packages/core` — pure TypeScript contract analysis engine.
- `packages/cli` — Node.js CLI for diffing, checking, initialization, and replay.
- `apps/web` — static React Studio.

## Built with Codex

Built through an 8-stage lifecycle: understand, design, scaffold, implement the core, add consumer impact and fix synthesis, build the CLI, create the Studio, then test, review, and automate. Model and reasoning effort were routed by task complexity. Custom `AGENTS.md` guidance, guarded Codex hooks, and the [`shapeproof-audit` skill](.agents/skills/shapeproof-audit/SKILL.md) support the workflow. The suite has **140 passing tests across 10 files**, including a **320-case property suite**. See the [Codex evidence pack](CODEX_EVIDENCE_PACK.md) for stage details and verification.

## Project docs

- [Specification](docs/SPEC.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Evidence pack](CODEX_EVIDENCE_PACK.md)
