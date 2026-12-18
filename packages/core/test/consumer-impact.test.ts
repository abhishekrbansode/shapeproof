import { describe, expect, it } from "vitest";
import { analyzeContracts, diffContracts, evaluateConsumers, incidentPresets, type Consumer } from "../src/index.js";
import { compileRule, evaluateRule } from "../src/rules.js";

const ledger = incidentPresets[0].consumers[0];
const router = incidentPresets[1].consumers[0];
const required = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error("Expected a value");
  return value;
};

describe("built-in incidents", () => {
  it.each([
    ["payment-webhook", "breaking", 1, 2, 0, ["/data/amount", "/data/currency"]],
    ["auth-token", "breaking", 1, 1, 0, ["/org_id"]],
    ["orders-pagination", "breaking", 1, 1, 0, ["/orders"]],
    ["recursive-schema", "safe", 0, 1, 1, ["/kind"]],
  ] as const)("%s has the expected findings and impact", (id, verdict, numerator, before, after, pointers) => {
    const preset = required(incidentPresets.find(preset => preset.id === id));
    const report = analyzeContracts(preset.baseline, preset.candidate, { consumers: preset.consumers });
    const { impact, snippets, ...diff } = report;
    expect(diff).toEqual(diffContracts(preset.baseline, preset.candidate));
    expect(diff.verdict).toBe(verdict);
    expect(diff.diagnostics).toEqual([]);
    expect(diff.findings.map(finding => finding.pointer)).toEqual(pointers);
    expect(impact.blastRadius).toEqual({ status: "scored", numerator, denominator: 1, percentage: numerator * 100 });
    expect(impact.preExistingFailures).toEqual([]);
    expect(impact.possibleViolations).toEqual([]);
    const rules = impact.consumers.flatMap(consumer => consumer.rules);
    expect(rules.filter(rule => rule.baseline?.passed)).toHaveLength(before);
    expect(rules.filter(rule => rule.baseline?.passed === false)).toHaveLength(0);
    expect(rules.filter(rule => rule.candidate?.passed)).toHaveLength(after);
    expect(rules.filter(rule => rule.candidate?.passed === false)).toHaveLength(before - after);
    expect(rules.flatMap(rule => rule.findingPointers)).toEqual(pointers);
    expect(snippets?.consumer).toBe(preset.consumers[0].name);
    if (id === "recursive-schema") expect(diff.findings[0].kind).toBe("union-narrowed");
    if (id === "auth-token") expect(rules[0].candidate).toEqual({ status: "present", value: null, passed: false });
    if (id === "orders-pagination") expect(rules[0].candidate).toEqual({ status: "missing", passed: false });
  });

  it("counts a ledger with two regressions once among multiple consumers", () => {
    const preset = incidentPresets[0];
    const observer = { name: "observer", rules: [{ path: "$.data", predicate: "object" }] };
    const report = analyzeContracts(preset.baseline, preset.candidate, {
      consumers: [ledger, observer],
      selectedConsumer: "observer",
    });
    expect(report.impact.consumers[0].rules.filter(rule => rule.candidate?.passed === false)).toHaveLength(2);
    expect(report.impact.blastRadius).toEqual({ status: "scored", numerator: 1, denominator: 2, percentage: 50 });
    expect(report.snippets?.consumer).toBe("observer");
  });
});

describe("fixture rules", () => {
  it("reuses frozen observations within each evaluation", () => {
    const fixture = { rows: [1] };
    const rule = { path: "$.rows", predicate: "array" };
    const evaluate = () => evaluateConsumers([{ name: "reader", rules: [rule, rule] }], {
      fixtures: { baseline: fixture, candidate: fixture },
    }).consumers[0].rules.map(result => {
      if (result.candidate?.status !== "present") throw new Error("Expected present rows");
      return result.candidate.value;
    });

    const [first, second] = evaluate();
    expect(first).toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    fixture.rows.push(2);
    expect(first).toEqual([1]);
    expect(evaluate()[0]).toEqual([1, 2]);
  });

  it("snapshots observed values with canonical key order in rule outcomes and serialized reports", () => {
    const rule = { path: "$", predicate: "object" };
    const compiled = compileRule(rule);
    if (typeof compiled === "string") throw new Error(compiled);

    const sorted = { ["__proto__"]: "own", constructor: 7, rows: [{ a: 1, b: 2 }] };
    const permuted = { rows: [{ b: 2, a: 1 }], constructor: 7, ["__proto__"]: "own" };
    const expectedValue = JSON.stringify(sorted);
    const observed = evaluateRule(permuted, compiled);
    const analyze = (baseline: typeof sorted, candidate: typeof sorted) =>
      analyzeContracts({ payload: baseline }, { payload: candidate }, {
        consumers: [{ name: "root reader", rules: [rule] }],
      });
    const report = analyze(sorted, permuted);
    const serialized = JSON.stringify(report);
    expect.soft(JSON.stringify(analyze(permuted, sorted))).toBe(serialized);

    sorted.rows[0].a = 3;
    permuted.rows.push({ a: 4, b: 5 });
    const { baseline, candidate } = report.impact.consumers[0].rules[0];
    for (const outcome of [observed, baseline, candidate]) {
      expect.soft(JSON.stringify(outcome?.status === "present" && outcome.value)).toBe(expectedValue);
    }
    expect(JSON.stringify(report)).toBe(serialized);
  });

  it("resolves root, escaped members and own prototype-like keys", () => {
    const consumer = {
      name: "literal keys",
      rules: [
        { path: "$", predicate: "object" },
        { path: `$["a~/b"]['__proto__'].constructor`, predicate: "integer > 0" },
        { path: String.raw`$['it\'s']["say\"hi"]`, predicate: "boolean" },
        { path: "$.constructor", predicate: "string", required: false },
      ],
    };
    const baseline = JSON.parse(`{"a~/b":{"__proto__":{"constructor":7}},"it's":{"say\\"hi":true}}`);
    const candidate = JSON.parse(`{"a~/b":{"__proto__":{"constructor":"7"}},"it's":{"say\\"hi":true}}`);
    const report = analyzeContracts({ payload: baseline }, { payload: candidate }, { consumers: [consumer] });
    const [root, nested, quoted, inherited] = report.impact.consumers[0].rules;
    expect(root.pointer).toBe("");
    expect(root.baseline).toEqual({ status: "present", passed: true, value: baseline });
    expect(nested.findingPointers).toEqual(["/a~0~1b/__proto__/constructor"]);
    expect(nested.baseline).toEqual({ status: "present", passed: true, value: 7 });
    expect(nested.candidate).toEqual({ status: "present", passed: false, value: "7" });
    expect(quoted.candidate).toEqual({ status: "present", passed: true, value: true });
    expect(inherited.candidate).toEqual({ status: "missing", passed: true });
    expect(Object.hasOwn(baseline["a~/b"], "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(baseline["a~/b"])).toBe(Object.prototype);
  });

  it("matches homogeneous item findings to nonzero indexes without matching sibling members", () => {
    const consumer = { name: "index reader", rules: [{ path: "$.orders[1].id", predicate: "integer" }] };
    const report = analyzeContracts(
      { payload: { orders: [{ id: 1 }, { id: 2 }], other: true } },
      { payload: { orders: [{ id: "1" }, { id: "2" }], other: 1 } },
      { consumers: [consumer] },
    );
    expect(report.impact.consumers[0].rules[0]).toMatchObject({
      pointer: "/orders/1/id",
      findingPointers: ["/orders/0/id"],
      candidate: { status: "present", passed: false, value: "2" },
    });
  });

  it("requires an array for indexes and treats holes and inherited array entries as missing", () => {
    const consumer = { name: "reader", rules: [{ path: "$[0]", predicate: "string" }] };
    const hole = new Array(1);
    Object.setPrototypeOf(hole, Object.assign(Object.create(Array.prototype), { 0: "inherited" }));
    const { consumers } = evaluateConsumers([consumer], { fixtures: { baseline: { 0: "object member" }, candidate: hole } });
    expect(consumers[0].rules[0].baseline).toEqual({ status: "missing", passed: false });
    expect(consumers[0].rules[0].candidate).toEqual({ status: "missing", passed: false });
  });

  it("records baseline failures separately, including recovered rules", () => {
    const impact = evaluateConsumers([ledger, router], {
      fixtures: {
        baseline: { data: { amount: "1250" }, org_id: null },
        candidate: { data: { amount: "1250", currency: "USD" }, org_id: null },
      },
    });
    expect(impact.blastRadius).toEqual({ status: "scored", numerator: 0, denominator: 2, percentage: 0 });
    expect(impact.preExistingFailures).toEqual([
      { consumer: "ledger", ruleIndex: 0, path: "$.data.amount" },
      { consumer: "ledger", ruleIndex: 1, path: "$.data.currency" },
      { consumer: "tenant router", ruleIndex: 0, path: "$.org_id" },
    ]);
    expect(impact.consumers[0].rules[1].candidate?.passed).toBe(true);
  });

  it("reports unscored when either consumers or a fixture pair are absent", () => {
    expect(evaluateConsumers([], { fixtures: { baseline: null, candidate: null } }).blastRadius)
      .toEqual({ status: "unscored" });
    expect(evaluateConsumers([ledger]).blastRadius).toEqual({ status: "unscored" });
    const sampled = analyzeContracts({ samples: [1, 2] }, { samples: ["1", "2"] }, {
      consumers: [{ name: "root", rules: [{ path: "$", predicate: "integer" }] }],
    });
    expect(sampled.impact.blastRadius).toEqual({ status: "unscored" });
    expect(sampled.snippets?.regressionTest).toBeNull();
    const replay = analyzeContracts({ samples: [1, 2] }, { samples: ["1", "2"] }, {
      consumers: [{ name: "root", rules: [{ path: "$", predicate: "integer" }] }],
      fixtures: { baseline: 1, candidate: "1" },
    });
    expect(replay.impact.blastRadius).toEqual({ status: "scored", numerator: 1, denominator: 1, percentage: 100 });
  });
});

describe("schema-only impact", () => {
  it("reports risks separately and distinguishes optional presence from nullable values", () => {
    const baseline = { type: "object", properties: { org_id: { type: "string" } }, required: ["org_id"] };
    const candidate = { type: "object", properties: { org_id: { type: ["string", "null"] } } };
    const consumer: Consumer = {
      name: "tenant router",
      rules: [
        { path: "$.org_id", predicate: "string | null" },
        { path: "$.org_id", predicate: "string", required: false },
        { path: "$.org_id", predicate: "string | null", required: false },
        { path: "$", predicate: "object" },
      ],
    };
    const { impact, snippets } = analyzeContracts({ schema: baseline }, { schema: candidate }, { consumers: [consumer] });
    expect(impact.blastRadius).toEqual({ status: "unscored" });
    expect(impact.preExistingFailures).toEqual([]);
    expect(impact.consumers[0].rules.every(rule => rule.baseline === null && rule.candidate === null)).toBe(true);
    expect(impact.possibleViolations).toEqual([0, 1].map(ruleIndex => ({
      consumer: "tenant router",
      ruleIndex,
      path: "$.org_id",
      pointer: "/org_id",
      findingPointers: ["/org_id"],
      reason: "candidate-may-violate",
    })));
    expect(snippets?.guard).toBeTruthy();
    expect(snippets?.regressionTest).toBeNull();
  });

  it("checks unchanged constraints, numeric literals, and required indexes", () => {
    const schema = {
      type: "object",
      required: ["orders", "amount"],
      properties: { orders: { type: "array", items: { type: "integer" } }, amount: { enum: [2, 4] } },
    };
    const consumer = { name: "reader", rules: [
      { path: "$.amount", predicate: "integer > 0" },
      { path: "$.amount", predicate: "integer > 3" },
      { path: "$.orders[0]", predicate: "integer" },
      { path: "$.orders[0]", predicate: "integer", required: false },
    ] };
    const { impact, findings } = analyzeContracts({ schema }, { schema }, { consumers: [consumer] });
    expect(findings).toEqual([]);
    expect(impact.possibleViolations.map(risk => risk.ruleIndex)).toEqual([1, 2]);
  });

  it("marks unsupported candidate schemas as incomplete instead of asserting a violation", () => {
    const report = analyzeContracts({ schema: true }, { schema: { pattern: "^x" } }, { consumers: [router] });
    expect(report.verdict).toBe("incomplete");
    expect(report.impact.possibleViolations[0].reason).toBe("candidate-schema-incomplete");
  });
});
