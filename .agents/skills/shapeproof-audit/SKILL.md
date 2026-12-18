---
name: shapeproof-audit
description: Audit API and webhook contracts with the built ShapeProof CLI, inspect consumer impact, and produce Markdown, JSON, or SARIF release reports.
---

# ShapeProof contract audit

Use the repository's built CLI with Node 22:

```sh
node packages/cli/dist/index.js <command> [options]
```

## Workflow

1. Run `node packages/cli/dist/index.js init <directory>` to create a starter `shapeproof.config.json`, `baseline.json`, and `candidate.json`. Initialization refuses to overwrite existing files.
2. Review the baseline and candidate contract inputs. Use `diff` for semantic contract changes:

   ```sh
   node packages/cli/dist/index.js diff --baseline baseline.json --candidate candidate.json --format markdown
   ```

3. Run `check` for the release gate and configured consumer rules. Use `--config` to select a config, `--consumer '<json>'` to add rules, and `--selected-consumer <name>` to choose the consumer for generated fixes.
4. Save repeatable check inputs with `--write-bundle replay.json`; later run `node packages/cli/dist/index.js replay replay.json` to reproduce the check gate.

## Reports and status codes

Analysis commands support `--format markdown`, `--format json`, and `--format sarif`. Markdown is suitable for review, JSON for automation, and SARIF for code scanning. Reports go to stdout; operational diagnostics go to stderr.

- Exit **0** means initialization succeeded or analysis passed.
- Exit **1** means a breaking contract diff or a newly failing consumer rule.
- Exit **2** means a usage, input, I/O, or incomplete-analysis error. This takes precedence over breaking findings.

When the report includes a selected consumer, inspect the synthesized Zod validation guard and Vitest regression test. Apply and review these generated snippets as fixes, then rerun the audit against the repaired candidate.

For any bug fix discovered during an audit, follow the repository's failing-test-first rule: add a regression test that fails for the bug before implementing the minimal fix.
