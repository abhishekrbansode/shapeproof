# ShapeProof architecture

## Package boundaries

| Package | Responsibilities and constraints |
| --- | --- |
| `packages/core` | Pure TypeScript library for inference, comparison, rule evaluation and snippet generation. Accept in-memory inputs and return immutable results. Zero network calls and zero native dependencies. Keep filesystem, DOM, clock, randomness and locale-sensitive ordering outside the core. |
| `packages/cli` | Node 22 adapter for files, stdin, configuration, report rendering and process exit status. Delegate all contract decisions to core. |
| `apps/web` | Static Vite + React + TypeScript SPA. Load presets and user inputs locally, present findings by path and consumer, and expose copyable guards and tests. Run analysis off the UI thread. |

## Analysis pipeline

Baseline and candidate payloads → schema inference → semantic diff → consumer impact evaluation → Zod/Vitest synthesis.

1. **Normalize inputs.** Keep fixtures for replay. Infer primitive types, object members and array element alternatives per side. Across samples, mark a property observed-required only when present in every observed object at that path. An empty array supplies no item-type evidence. Carry unknowns and inference provenance forward. When an explicit schema is supplied for a side, use it as the contract and retain its fixture as an example.
2. **Compare contracts.** Normalize supported schema constructs into a graph, retaining stable source pointers and local reference targets. Memoize baseline/candidate node pairs during traversal. Evaluate producer-output compatibility as defined in [the specification](SPEC.md). Bound traversal and union analysis with deterministic work limits. An unresolved reference, exceeded limit or undecidable comparison produces a diagnostic with its location.
3. **Evaluate consumers.** Compile the supported JSONPath-style subset into member and index tokens. Evaluate declared predicates on each fixture, join rule outcomes to relevant changed paths, then aggregate by consumer. Keep concrete regressions, existing failures and schema-only risks distinguishable in the report.
4. **Synthesize and render.** Generate guards from supported baseline constraints and tests from those constraints plus fixtures. Serialize input strings as literals and preserve unusual member names. Return snippets as text. Both adapters consume one versioned report containing findings, diagnostics, rule results, impact counts and snippets. Order findings by pointer then kind using locale-independent ordering.

## CLI contract

| Command | Behavior |
| --- | --- |
| `diff` | Compare a baseline and candidate and render the semantic findings. |
| `check` | Run the comparison and configured consumer rules as a release gate. |
| `init` | Write starter configuration and sample inputs. Refuse conflicting destination files. |
| `replay` | Re-run a saved, versioned input bundle containing both sides, consumer rules and analysis options. Apply the same gate as `check`. |

Analysis commands support Markdown for review, JSON for automation and SARIF for code scanning. SARIF results carry stable rule IDs, severity and source locations where available. Write reports to stdout and operational diagnostics to stderr. Exit **0** for successful initialization or a passing analysis, **1** for a breaking diff or, on a consumer gate, a newly failing consumer rule, and **2** for usage, input, I/O or incomplete-analysis errors. Code 2 takes precedence if the report also contains breaking findings.

## Studio performance and sharing

The initial-load target is **under 500 ms** from navigation start to interactive preset selection. Measure the 75th percentile of 20 cold-cache runs against a production static build in desktop Chromium at 20 Mbps down and 40 ms round-trip latency. Defer the analysis worker and code-generation UI until needed. A versioned URL fragment restores the preset or embedded fixture pair, schema overrides and rules on reload. Generate the link on explicit share. Validate the version and decoded size before analysis and report oversized state in the UI.

## Testing and PR gate

| Layer | Required evidence |
| --- | --- |
| Core unit | Golden findings and impact counts for all four presets. Run identical fixtures in Node 22 and a browser and compare serialized reports. Exercise generated Zod guards and Vitest tests against broken and repaired candidates. |
| Property-based | Use recorded seeds and shrunk counterexamples for recursive local references, overlapping unions, missing/null combinations, escaped pointers and prototype-like names. Check termination within limits, pointer round-trips, identity comparisons on supported schemas and invariance under object-key permutation. |
| CLI end to end | Spawn the built CLI in temporary directories. Cover all commands, report formats, exit codes, malformed inputs, conflicting init destinations and replay equivalence. Parse JSON and validate SARIF output. |
| Studio | Open each preset, round-trip shared state in a fresh tab, and measure initial load under the stated profile. |
| GitHub PR gate | Require lint, typecheck, tests and production builds before merge. Exercise the built CLI against passing and breaking fixture pairs and assert their exit codes. Record stage verification in the PR evidence pack. For bug fixes, capture a failing regression test before the minimal fix. |
