import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const executable = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const ledger = { name: "Ledger", rules: [{ path: "$.amount", predicate: "integer > 0" }] };
const baseline = "baseline.json";
const candidate = "candidate.json";
const config = "shapeproof.config.json";
const bundle = "replay.json";
let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "shapeproof-cli-"));
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

function json(file: string, value: unknown) {
  writeFileSync(join(cwd, file), JSON.stringify(value));
}

function run(args: string[], input?: string, directory = cwd) {
  const result = spawnSync(process.execPath, [executable, ...args], {
    cwd: directory, input, encoding: "utf8", timeout: 5000,
  });
  if (result.error) throw result.error;
  expect(result.signal).toBeNull();
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function operationalError(args: string[], message: RegExp, input?: string) {
  const result = run(args, input);
  expect(result.status).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(message);
}

function pair(before: unknown, after: unknown) {
  json(baseline, before);
  json(candidate, after);
}

describe("CLI entry point", () => {
  it("preserves the executable shebang and shows help and version", () => {
    expect(readFileSync(executable, "utf8").split("\n")[0]).toBe("#!/usr/bin/env node");
    for (const args of [["--help"], ["-h"], ["diff", "--help"]]) {
      const result = run(args);
      expect(result).toMatchObject({ status: 0, stderr: "" });
      for (const command of ["diff", "check", "init", "replay"]) expect(result.stdout).toContain(command);
    }
    for (const flag of ["--version", "-v"]) {
      const result = run([flag]);
      expect(result).toMatchObject({ status: 0, stderr: "" });
      expect(result.stdout).toMatch(/ShapeProof CLI v\d+\.\d+\.\d+ \(engine v\d+\.\d+\.\d+\)/);
    }
  });

  it.each([
    [["unknown"], /Unknown command/],
    [["diff", "--format", "yaml"], /Unknown format/],
    [["diff", "--baseline"], /Expected a value/],
    [["diff", "--config", "config.json"], /Unknown option/],
    [["check"], /Missing baseline/],
    [["replay"], /Expected one replay bundle/],
  ] as const)("rejects invalid invocation %j on stderr", (args, error) => {
    operationalError([...args], error);
  });
});

describe("diff", () => {
  it("prints a safe Markdown report by default", () => {
    pair({ amount: 1250 }, { amount: 1500, currency: "USD" });
    const result = run(["diff", baseline, candidate]);
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(result.stdout).toContain("**Verdict:** safe");
    expect(result.stdout).toContain("property-added");
    expect(result.stdout).toContain("/currency");
  });

  it("reports a blocking change with deterministic versioned JSON", () => {
    pair({ amount: 1250 }, { amount: "1250" });
    const args = ["diff", "--baseline", baseline, "--candidate", candidate, "--format=json"];
    const result = run(args);
    expect(result).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      reportVersion: 1,
      verdict: "breaking",
      findings: [{ severity: "breaking", kind: "type-changed", pointer: "/amount" }],
      diagnostics: [],
    });
    expect(run(args)).toEqual(result);
  });

  it.each(["baseline", "candidate"])("reads the %s from stdin", side => {
    json(baseline, { amount: 1200 });
    json(candidate, { amount: 1300 });
    const result = run(["diff", side === "baseline" ? "-" : baseline, side === "candidate" ? "-" : candidate],
      '{"amount":1250}');
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(result.stdout).toContain("**Verdict:** safe");
  });

  it("uses explicit schemas and supports mixing a schema with a positional payload", () => {
    json(baseline, { type: "integer" });
    json(candidate, { type: ["integer", "null"] });
    const args = ["diff", "--baseline-schema", baseline, "--candidate-schema", candidate, "--format", "json"];
    const result = run(args);
    expect(result).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      baseline: { source: "schema" },
      candidate: { source: "schema" },
      verdict: "breaking",
      findings: [expect.objectContaining({ kind: "null-allowed", pointer: "" })],
    });

    json(candidate, 1250);
    const mixed = run(["diff", "--baseline-schema", baseline, candidate, "--format", "json"]);
    expect(mixed).toMatchObject({ status: 0, stderr: "" });
    expect(JSON.parse(mixed.stdout)).toMatchObject({ candidate: { source: "inferred" }, verdict: "safe" });
  });

  it("has valid SARIF structure, stable rule identifiers, URI encoding and logical pointers", () => {
    const file = "candidate #1.json";
    json(baseline, { "a~/b": 1 });
    writeFileSync(join(cwd, file), '{\n  "a~/b": "1",\n  "other": true\n}\n');
    const result = run(["diff", baseline, file, "--format", "sarif"]);
    expect(result).toMatchObject({ status: 1, stderr: "" });
    const sarif = JSON.parse(result.stdout);
    expect(sarif).toMatchObject({
      $schema: "https://json.schemastore.org/sarif-2.1.0.json",
      version: "2.1.0",
      runs: [{
        originalUriBaseIds: { SRCROOT: { uri: expect.stringMatching(/^file:\/\/\//) } },
        tool: { driver: {
          name: "ShapeProof",
          version: expect.any(String),
          rules: [
            { id: "shapeproof/type-changed", shortDescription: { text: expect.any(String) } },
            { id: "shapeproof/property-added", shortDescription: { text: expect.any(String) } },
          ],
        } },
        results: [{
          ruleId: "shapeproof/type-changed",
          level: "error",
          message: { text: expect.stringContaining("/a~0~1b") },
          locations: [{
            physicalLocation: {
              artifactLocation: { uri: "candidate%20%231.json", uriBaseId: "SRCROOT" },
              region: { startLine: 1, endLine: 5 },
            },
            logicalLocations: [{ fullyQualifiedName: "/a~0~1b" }],
            properties: { jsonPointer: "/a~0~1b" },
          }],
        }, {
          ruleId: "shapeproof/property-added",
          level: "note",
          message: { text: expect.stringContaining("/other") },
          locations: [expect.objectContaining({ properties: { jsonPointer: "/other" } })],
        }],
      }],
    });
    const stdin = run(["diff", baseline, "-", "--format", "sarif"], '{"a~/b":"1"}');
    const location = JSON.parse(stdin.stdout).runs[0].results[0].locations[0];
    expect(location).toEqual({
      logicalLocations: [{ fullyQualifiedName: "/a~0~1b" }],
      properties: { jsonPointer: "/a~0~1b" },
    });
  });

  it("escapes braces in SARIF message text and preserves the raw JSON pointer", () => {
    pair({ "{0}": 1 }, { "{0}": "x" });
    const result = run(["diff", baseline, candidate, "--format", "sarif"]);
    expect(result).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(result.stdout).runs[0].results[0]).toMatchObject({
      ruleId: "shapeproof/type-changed",
      message: { text: expect.stringContaining("/{{0}}") },
      locations: [{
        logicalLocations: [{ fullyQualifiedName: "/{0}" }],
        properties: { jsonPointer: "/{0}" },
      }],
    });
  });

  it("uses # for root SARIF logical location", () => {
    pair(1, "1");
    const res = run(["diff", baseline, candidate, "--format", "sarif"]);
    expect(JSON.parse(res.stdout).runs[0].results[0].locations[0]).toMatchObject({
      logicalLocations: [{ fullyQualifiedName: "#" }], properties: { jsonPointer: "" },
    });
  });

  it("prints incomplete-analysis diagnostics in the report and exits 2", () => {
    json(baseline, { $ref: "#/missing" });
    json(candidate, { type: "string" });
    const result = run(["diff", "--baseline-schema", baseline, "--candidate-schema", candidate, "--format", "json"]);
    expect(result).toMatchObject({ status: 2, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      verdict: "incomplete",
      diagnostics: [expect.objectContaining({ kind: "incomplete-analysis", side: "baseline" })],
    });
  });

  it("rejects malformed, missing and duplicate-stdin inputs as operational errors", () => {
    json(baseline, { amount: 1250 });
    operationalError(["diff", baseline, candidate], /ENOENT/);
    writeFileSync(join(cwd, candidate), "{ invalid");
    operationalError(["diff", baseline, candidate], /Invalid JSON.*candidate\.json/);
    operationalError(["diff", baseline, "-"], /Invalid JSON in stdin/, "undefined");
    operationalError(["diff", "-", "-"], /Stdin.*only/, "1250");
    mkdirSync(join(cwd, "directory"));
    operationalError(["diff", baseline, "directory"], /EISDIR/);
  });

  it("accepts one leading UTF-8 BOM and rejects a second", () => {
    json(baseline, 1);
    const args = ["diff", baseline, candidate];
    writeFileSync(join(cwd, candidate), "\uFEFF1");
    expect(run(args)).toMatchObject({ status: 0, stderr: "" });
    writeFileSync(join(cwd, candidate), "\uFEFF\uFEFF1");
    operationalError(args, /Invalid JSON in candidate\.json/);
  });

  it("rejects invalid UTF-8 bytes inside a JSON string", () => {
    json(baseline, "\uFFFD");
    writeFileSync(join(cwd, candidate), Buffer.from([0x22, 0xff, 0x22]));
    operationalError(["diff", baseline, candidate], /\S/);
  });

  it("rejects duplicate stdin while the input pipe is still open", async () => {
    const child = spawn(process.execPath, [executable, "diff", "-", "-"], {
      cwd, stdio: ["pipe", "ignore", "pipe"], timeout: 2000, killSignal: "SIGKILL",
    });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    const [status, signal] = await once(child, "close");
    expect(signal, "CLI must exit before stdin closes").toBeNull();
    expect(status).toBe(2);
    expect(stderr).toMatch(/Stdin.*only/i);
  });

  it("maps report write failures to exit 2 and stderr", () => {
    pair(1, "1");
    const fd = openSync(join(cwd, candidate), "r");
    try {
      const result = spawnSync(process.execPath, [executable, "diff", baseline, candidate], {
        cwd, stdio: ["ignore", fd, "pipe"], encoding: "utf8", timeout: 5000,
      });
      if (result.error) throw result.error;
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/shapeproof:.*(?:EBADF|EPIPE)/);
      expect(readFileSync(join(cwd, candidate), "utf8")).toBe('"1"');
    } finally {
      closeSync(fd);
    }
  });
});

describe("check and replay", () => {
  it("reports a consumer-only regression, blast radius, pre-existing failures and copyable fixes", () => {
    pair({ amount: 1250 }, { amount: 0 });
    json(config, {
      baseline, candidate,
      consumers: [ledger, { name: "Metrics", rules: [{ path: "$.currency", predicate: "string" }] }],
    });
    const result = run(["check"]);
    expect(result).toMatchObject({ status: 1, stderr: "" });
    for (const expected of ["**Verdict:** safe", "**Release gate:** failed", "1/2 consumers (50%)",
      "Pre-existing rule failures:** 1", "Pass (1250)", "Fail (0)", "New failure",
      "Zod guard", "Vitest regression test", 'import { z } from "zod";', 'import { expect, it } from "vitest";']) {
      expect(result.stdout).toContain(expected);
    }

    const sarif = run(["check", "--format", "sarif"]);
    expect(JSON.parse(sarif.stdout).runs[0].results).toMatchObject([{
      ruleId: "shapeproof/consumer-regression",
      level: "error",
      locations: [expect.objectContaining({ properties: { jsonPointer: "/amount" } })],
    }]);
  });

  it("locates an incomplete consumer rule at its config file in SARIF", () => {
    pair({ amount: 1 }, { amount: 1 });
    json(config, {
      baseline, candidate,
      consumers: [{ name: "Ledger", rules: [{ path: "$..amount", predicate: "integer" }] }],
    });
    const result = run(["check", "--config", config, "--format", "sarif"]);
    expect(result).toMatchObject({ status: 2, stderr: "" });
    expect(JSON.parse(result.stdout).runs[0].results).toMatchObject([{
      ruleId: "shapeproof/consumer-rule-incomplete",
      locations: [{
        physicalLocation: { artifactLocation: { uri: config, uriBaseId: "SRCROOT" } },
      }],
    }]);
  });

  it("passes pre-existing failures and resolves config paths independently of cwd", () => {
    mkdirSync(join(cwd, "config"));
    json("config/before.json", { amount: 0 });
    json("config/after.json", { amount: -1 });
    json("config/release.json", { baseline: "before.json", candidate: "after.json", consumers: [ledger] });
    const result = run(["check", "--config", "config/release.json", "--format", "json"]);
    expect(result).toMatchObject({ status: 0, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      verdict: "safe",
      impact: {
        blastRadius: { status: "scored", numerator: 0, denominator: 1, percentage: 0 },
        preExistingFailures: [{ consumer: "Ledger", path: "$.amount", ruleIndex: 0 }],
      },
    });
  });

  it("keeps a breaking diff gated even without configured consumers", () => {
    pair({ amount: 1250 }, { amount: "1250" });
    expect(run(["check", baseline, candidate])).toMatchObject({ status: 1, stderr: "" });
  });

  it("gives invalid rules precedence over breaking findings and newly failing rules", () => {
    pair({ amount: 1250 }, { amount: "1250" });
    const invalid = { name: "Broken rule", rules: [{ path: "$..amount", predicate: "integer" }] };
    const result = run(["check", baseline, candidate, "--consumer", JSON.stringify(ledger),
      "--consumer", JSON.stringify(invalid), "--format", "json", "--write-bundle", bundle]);
    expect(result).toMatchObject({ status: 2, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      verdict: "breaking",
      impact: {
        blastRadius: { numerator: 1 },
        consumers: [
          { rules: [{ baseline: { passed: true }, candidate: { passed: false } }] },
          { rules: [expect.objectContaining({ issue: expect.stringContaining("Unsupported path") })] },
        ],
      },
    });
    expect(run(["replay", bundle, "--format", "json"])).toEqual(result);
  });

  it("reports schema-only risks and fails incomplete consumer schema evaluations", () => {
    json(baseline, { type: "integer" });
    json(candidate, { type: "integer" });
    const args = ["check", "--baseline-schema", baseline, "--candidate-schema", candidate,
      "--consumer", JSON.stringify({ name: "Positive", rules: [{ path: "$", predicate: "integer > 0" }] }),
      "--format", "json"];
    const possible = run(args);
    expect(possible).toMatchObject({ status: 0, stderr: "" });
    expect(JSON.parse(possible.stdout).impact).toMatchObject({
      blastRadius: { status: "unscored" },
      possibleViolations: [{ reason: "candidate-may-violate", pointer: "" }],
    });
    json(candidate, { $ref: "#/missing" });
    const incomplete = run(args);
    expect(incomplete).toMatchObject({ status: 2, stderr: "" });
    expect(JSON.parse(incomplete.stdout).impact.possibleViolations[0].reason).toBe("candidate-schema-incomplete");
  });

  it.each(["markdown", "json", "sarif"])("replays the exact %s report after its source files disappear", format => {
    pair({ amount: 1250 }, { amount: -1 });
    json("schema.json", { type: "object", properties: { amount: { type: "integer" } }, required: ["amount"] });
    const original = run(["check", baseline, candidate, "--baseline-schema", "schema.json",
      "--candidate-schema", "schema.json", "--consumer", JSON.stringify(ledger),
      "--selected-consumer", ledger.name, "--format", format, "--write-bundle", bundle]);
    expect(original).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(readFileSync(join(cwd, bundle), "utf8"))).toMatchObject({
      bundleVersion: 1,
      baseline: { schema: { type: "object" }, payload: { amount: 1250 } },
      candidate: { schema: { type: "object" }, payload: { amount: -1 } },
      options: { consumers: [ledger], selectedConsumer: ledger.name },
    });
    for (const file of [baseline, candidate, "schema.json"]) rmSync(join(cwd, file));
    const otherCwd = join(cwd, "elsewhere");
    mkdirSync(otherCwd);
    expect(run(["replay", join(cwd, bundle), "--format", format], undefined, otherCwd)).toEqual(original);
  });

  it("preserves signed zero and passing status through replay", () => {
    json(baseline, { amount: 0 });
    const original = run(["check", baseline, "-", "--consumer", JSON.stringify(ledger),
      "--format", "json", "--write-bundle", bundle], '{"amount":-0}');
    expect(original).toMatchObject({ status: 0, stderr: "" });
    expect(Object.is(JSON.parse(original.stdout).impact.consumers[0].rules[0].candidate.value, -0)).toBe(true);
    expect(run(["replay", bundle, "--format", "json"])).toEqual(original);
  });

  it("loads a standalone bundle with explicit fixtures and analysis options", () => {
    const input = {
      bundleVersion: 1,
      baseline: { schema: { type: "integer" } },
      candidate: { schema: { type: "integer" } },
      options: {
        fixtures: { baseline: 5, candidate: -2 },
        consumers: [{ name: "Positive", rules: [{ path: "$", predicate: "integer > 0" }] }],
      },
    };
    const result = run(["replay", "-", "--format", "json"], JSON.stringify(input));
    expect(result).toMatchObject({ status: 1, stderr: "" });
    expect(JSON.parse(result.stdout)).toMatchObject({
      verdict: "safe",
      impact: { blastRadius: { status: "scored", numerator: 1, denominator: 1, percentage: 100 } },
    });
  });

  it("reports malformed configs, invalid bundles and bundle write errors on stderr", () => {
    pair({ amount: 1250 }, { amount: "1250" });
    writeFileSync(join(cwd, config), "{ invalid");
    operationalError(["check", baseline, candidate], /Invalid JSON/);
    json(config, { consumers: [{ name: "Invalid", rules: "integer" }] });
    operationalError(["check", baseline, candidate], /Expected an array.*rules/);
    operationalError(["check", baseline, candidate, "--config", "missing.json"], /ENOENT/);
    operationalError(["check", baseline, candidate, "--config", baseline], /Unknown field/);
    rmSync(join(cwd, config));
    operationalError(["check", baseline, candidate, "--write-bundle", "missing/out.json"], /ENOENT/);
    operationalError(["replay", bundle], /ENOENT/);
    writeFileSync(join(cwd, bundle), "{invalid");
    operationalError(["replay", bundle], /Invalid JSON/);
    json(bundle, { bundleVersion: 2 });
    operationalError(["replay", bundle], /Unsupported bundleVersion/);
    json(bundle, { bundleVersion: 1, baseline: { schema: true }, candidate: {}, options: {} });
    operationalError(["replay", bundle], /Expected payload, samples, or schema/);
  });
});

describe("init", () => {
  it.each([false, true])("creates a usable starter config and fixtures (explicit target: %s)", explicit => {
    const target = explicit ? join(cwd, "nested", "starter") : cwd;
    expect(run(explicit ? ["init", target] : ["init"])).toMatchObject({ status: 0, stderr: "" });
    expect(readdirSync(target).sort()).toEqual([baseline, candidate, config].sort());
    const check = run(["check", "--format", "json"], undefined, target);
    expect(check).toMatchObject({ status: 0, stderr: "" });
    expect(JSON.parse(check.stdout)).toMatchObject({
      verdict: "safe",
      impact: { consumers: [{ name: "Ledger" }] },
    });
  });

  it.each([config, baseline, candidate])("refuses an existing %s before writing any starter file", file => {
    writeFileSync(join(cwd, file), "keep this exactly\n");
    operationalError(["init"], /Refusing to overwrite/);
    expect(readdirSync(cwd)).toEqual([file]);
    expect(readFileSync(join(cwd, file), "utf8")).toBe("keep this exactly\n");
  });

  it("treats a dangling symlink as an existing destination", () => {
    symlinkSync("missing.json", join(cwd, candidate));
    operationalError(["init"], /Refusing to overwrite/);
    expect(readdirSync(cwd)).toEqual([candidate]);
    expect(existsSync(join(cwd, "missing.json"))).toBe(false);
  });
});
