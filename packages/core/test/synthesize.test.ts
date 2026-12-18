import ts from "typescript";
import { describe, expect, it } from "vitest";
import * as zod from "zod";
import { analyzeContracts, incidentPresets, synthesizeFix, type Consumer } from "../src/index.js";

const required = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error("Expected a synthesized value");
  return value;
};

function runSnippet(source: string) {
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, strict: true },
    reportDiagnostics: true,
  });
  expect(diagnostics).toEqual([]);
  const exports: { consumerGuard?: zod.ZodType } = {};
  const imports = {
    zod,
    vitest: { expect, it: (_title: string, test: () => void) => test() },
  };
  new Function("exports", "require", outputText)(exports, (name: keyof typeof imports) => imports[name]);
  return required(exports.consumerGuard);
}

describe("synthesized snippets", () => {
  it.each(incidentPresets)("runs the $id regression test against incident and repaired fixtures", preset => {
    const { snippets } = analyzeContracts(preset.baseline, preset.candidate, { consumers: preset.consumers });
    expect(snippets?.issues).toEqual([]);
    const code = required(required(snippets).regressionTest);
    const guard = runSnippet(required(required(snippets).guard));
    if (!("payload" in preset.baseline) || !("payload" in preset.candidate)) throw new Error("Missing preset fixtures");
    expect(guard.safeParse(preset.baseline.payload).success).toBe(true);
    const breaks = preset.id !== "recursive-schema";
    expect(guard.safeParse(preset.candidate.payload).success).toBe(!breaks);
    if (breaks) expect(() => runSnippet(code)).toThrow(/Candidate fixture/);
    else expect(() => runSnippet(code)).not.toThrow();

    const repaired = synthesizeFix(preset.consumers[0], {
      baseline: preset.baseline.payload,
      candidate: preset.baseline.payload,
    });
    expect(() => runSnippet(required(repaired.regressionTest))).not.toThrow();
  });

  it("preserves missing versus present null, positive integers and strict numeric predicates", () => {
    const consumer = { name: "ledger", rules: [
      { path: "$.items[0]", predicate: "integer > 0" },
      { path: "$.requiredNullable", predicate: "string | null" },
      { path: "$.optional", predicate: "number <= 1.5", required: false },
    ] };
    const guard = runSnippet(required(synthesizeFix(consumer).guard));
    for (const amount of [1, Number.MAX_SAFE_INTEGER + 1, Number.MAX_VALUE]) {
      expect(guard.safeParse({ items: [amount], requiredNullable: null }).success).toBe(true);
    }
    for (const amount of [0, -1, 0.5, "3", null, Infinity]) {
      expect(guard.safeParse({ items: [amount], requiredNullable: null }).success).toBe(false);
    }
    expect(guard.safeParse({ items: [], requiredNullable: "yes" }).success).toBe(false);
    expect(guard.safeParse({ items: [2] }).success).toBe(false);
    expect(guard.safeParse({ items: [2], requiredNullable: "yes", optional: null }).success).toBe(false);
    expect(guard.safeParse({ items: [2], requiredNullable: "yes", optional: undefined }).success).toBe(false);
    expect(guard.safeParse({ items: [2], requiredNullable: "yes", optional: 1.5 }).success).toBe(true);
    expect(guard.safeParse({ items: [2], requiredNullable: "yes", optional: 1.51 }).success).toBe(false);
  });

  it("replays unusual keys as own data without mutating prototypes", () => {
    const consumer = { name: 'keys "quoted"\nreader', rules: [
      { path: `$['__proto__']["a~/b"].constructor`, predicate: "integer" },
      { path: "$.constructor", predicate: "string", required: false },
    ] };
    const baseline = JSON.parse('{"__proto__":{"a~/b":{"constructor":7}},"constructor":"literal"}');
    const candidate = JSON.parse('{"__proto__":{"a~/b":{"constructor":"7"}}}');
    const result = synthesizeFix(consumer, { baseline, candidate });
    const guard = runSnippet(required(result.guard));
    const guarded = guard.parse(baseline) as object;
    expect(guarded).toBe(baseline);
    expect(Object.getPrototypeOf(guarded)).toBe(Object.prototype);
    expect(Object.hasOwn(guarded, "__proto__")).toBe(true);
    expect(Object.hasOwn(guarded, "constructor")).toBe(true);
    expect(guard.safeParse(Object.create(baseline)).success).toBe(false);
    expect(guard.safeParse(JSON.parse('{"__proto__":{"a~/b":{"constructor":7}}}')).success).toBe(true);
    expect(() => runSnippet(required(result.regressionTest))).toThrow(/Candidate fixture/);
    expect(() => runSnippet(required(synthesizeFix(consumer, { baseline, candidate: baseline }).regressionTest))).not.toThrow();
  });

  it("suppresses both snippets and identifies each unsupported rule", () => {
    const consumer: Consumer = { name: "unsupported", rules: [
      { path: "$.count", predicate: "integer" },
      { path: "$.items[*]", predicate: "string" },
      { path: "$.count", predicate: "integer % 2 = 0" },
      { path: String.raw`$["bad\q"]`, predicate: "null" },
    ] };
    const report = analyzeContracts({ payload: { count: 1 } }, { payload: { count: 2 } }, { consumers: [consumer] });
    expect(report.snippets).toMatchObject({
      guard: null,
      regressionTest: null,
      issues: [
        { snippet: "guard-and-test", ruleIndex: 1, path: "$.items[*]", message: expect.stringContaining("Unsupported path") },
        { snippet: "guard-and-test", ruleIndex: 2, path: "$.count", message: expect.stringContaining("Unsupported predicate") },
        { snippet: "guard-and-test", ruleIndex: 3, message: expect.stringContaining("Unsupported path") },
      ],
    });
    expect(report.impact.consumers[0].rules.map(rule => rule.issue !== null)).toEqual([false, true, true, true]);
  });

  it("suppresses only the test when a fixture cannot be serialized faithfully", () => {
    const consumer = { name: "reader", rules: [{ path: "$.value", predicate: "number" }] };
    const result = synthesizeFix(consumer, { baseline: { value: 1 }, candidate: { value: Infinity } });
    expect(result.guard).toBeTruthy();
    expect(result.regressionTest).toBeNull();
    expect(result.issues).toEqual([
      { snippet: "test", side: "candidate", path: "/value", message: "Fixture contains a non-JSON value" },
    ]);
  });
});
