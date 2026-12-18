import { describe, expect, it } from "vitest";
import { decodePointer, diffContracts, encodePointer } from "../src/index.js";

const schemas = (baseline: unknown, candidate: unknown) =>
  diffContracts({ schema: baseline }, { schema: candidate });
const payloads = (baseline: unknown, candidate: unknown) =>
  diffContracts({ payload: baseline }, { payload: candidate });
const changes = (report: ReturnType<typeof diffContracts>) =>
  report.findings.map(({ pointer, kind }) => [pointer, kind]);
const string = { type: "string" };
const integer = { type: "integer" };
const object = (properties: object, required = Object.keys(properties)) =>
  ({ type: "object", properties, required });
const tree = (kinds: string[], sibling = string) => ({
  $ref: "#/$defs/node",
  $defs: { node: object({
    children: { type: "array", items: { $ref: "#/$defs/node" } },
    kind: { oneOf: kinds.map(value => ({ const: value })) },
    name: sibling,
  }) },
});

describe("Studio incident contracts", () => {
  it("reports both payment regressions in pointer order", () => {
    const report = payloads({ data: { amount: 1250, currency: "USD" } },
      { data: { currency: null, amount: "1250" } });
    expect(report).toMatchObject({ reportVersion: 1, verdict: "breaking" });
    expect(changes(report)).toEqual([
      ["/data/amount", "type-changed"], ["/data/currency", "null-allowed"],
    ]);
    expect(report.findings[0]).toMatchObject({ baseline: "integer", candidate: "string" });
  });
  it("reports a present null in an auth token", () => {
    expect(changes(payloads({ org_id: "acme" }, { org_id: null })))
      .toEqual([["/org_id", "null-allowed"]]);
  });
  it("reports the changed orders container", () => {
    expect(changes(payloads({ orders: [{ id: 7 }] },
      { orders: { items: [{ id: 7 }], next_cursor: "p2" } })))
      .toEqual([["/orders", "type-changed"]]);
  });
  it("uses recursive schema guarantees even when both example leaves match", () => {
    const payload = { children: [], kind: "leaf", name: "" };
    const report = diffContracts({ schema: tree(["leaf", "branch"]), payload },
      { schema: tree(["leaf"]), payload });
    expect(report.verdict).toBe("safe");
    expect(changes(report)).toEqual([["/kind", "union-narrowed"]]);
    expect(report.baseline.source).toBe("schema");
  });
});

describe("schema semantics", () => {
  it("compares resolved pairs, checks siblings and terminates", () => {
    expect(schemas(tree(["leaf"]), tree(["leaf"]))).toMatchObject({
      verdict: "safe", findings: [], diagnostics: [],
    });
    expect(changes(schemas(tree(["leaf"]), tree(["leaf"], integer))))
      .toEqual([["/name", "type-changed"]]);
    const ref = { $ref: "#/$defs/value", $defs: { value: true } };
    expect(schemas({ ...ref, type: "integer" }, { ...ref, type: "string" }).verdict)
      .toBe("breaking");
    const shared = { $defs: { value: string }, ...object({
      a: { $ref: "#/$defs/value" }, b: { $ref: "#/$defs/value" },
    }) };
    expect(changes(schemas(shared, object({ a: string, b: integer }))))
      .toEqual([["/b", "type-changed"]]);
  });
  it("distinguishes exclusive collapse, partial overlap, widening and preservation", () => {
    const number = { type: "number" };
    expect(schemas({ oneOf: [integer] }, { oneOf: [integer, integer] }))
      .toMatchObject({ verdict: "breaking", findings: [{ kind: "union-empty" }] });
    expect(schemas({ anyOf: [integer] }, { anyOf: [integer, integer] }))
      .toMatchObject({ verdict: "safe", findings: [] });
    expect(schemas({ oneOf: [number, integer] }, number).verdict).toBe("breaking");
    expect(schemas(number, { oneOf: [number, integer] }).verdict).toBe("safe");
    for (const keyword of ["oneOf", "anyOf"]) {
      const narrow = { [keyword]: [integer] };
      const wide = { [keyword]: [integer, string] };
      expect(schemas(narrow, wide).verdict).toBe("breaking");
      expect(schemas(wide, narrow).verdict).toBe("safe");
    }
  });
  it("distinguishes required nullable strings from optional non-null strings", () => {
    const baseline = object({ name: string });
    expect(changes(schemas(baseline, object({ name: { type: ["null", "string"] } }))))
      .toEqual([["/name", "null-allowed"]]);
    expect(changes(schemas(baseline, object({ name: string }, []))))
      .toEqual([["/name", "property-optional"]]);
    expect(payloads(1250, "1250")).toMatchObject({
      verdict: "breaking", findings: [{ pointer: "", kind: "type-changed" }],
    });
  });
  it("keeps an empty oneOf safe on an optional property and breaking at required positions", () => {
    const empty = { oneOf: [integer, integer] };
    expect(schemas(integer, empty)).toMatchObject({
      verdict: "breaking", findings: [{ kind: "union-empty", pointer: "" }],
    });
    expect(schemas(object({ v: integer }), object({ v: empty }))).toMatchObject({
      verdict: "breaking", findings: [{ kind: "union-empty", pointer: "/v" }],
    });
    const baseline = object({ v: integer }, []);
    expect(schemas(baseline, object({ v: false }, [])).verdict).toBe("safe");
    expect(schemas(baseline, object({ v: empty }, [])).verdict).toBe("safe");
  });
  it("handles additional properties and candidate constraints at omitted optional keys", () => {
    const base = object({ x: integer }, []);
    expect(schemas(base, object({})).verdict).toBe("breaking");
    expect(schemas({ ...base, additionalProperties: false }, object({ x: integer, y: string })).verdict)
      .toBe("breaking");
    expect(payloads({ x: 1 }, { x: 2, y: true }).verdict).toBe("safe");
  });
  it("handles joint union coverage and heterogeneous arrays", () => {
    expect(schemas({ anyOf: [{ const: true }, { const: false }] }, { type: "boolean" }).verdict)
      .toBe("safe");
    const array = (items: object) => ({ type: "array", items });
    expect(schemas({ anyOf: [array(integer), array(string)] }, array({ anyOf: [string, integer] })).verdict)
      .toBe("breaking");
  });
});

describe("inference, pointers and incomplete analysis", () => {
  it("combines observations across samples and array members", () => {
    const report = diffContracts({ payload: { x: 1 } }, { samples: [{ x: 2 }, {}] });
    expect(changes(report)).toEqual([["/x", "property-optional"]]);
    expect(payloads([{ x: 1 }], [{ x: 2 }, {}]).verdict).toBe("breaking");
    expect(payloads([1], []).verdict).toBe("incomplete");
    expect(payloads(1, 2).findings).toEqual([]);
  });
  it("round trips arbitrary member tokens and the empty root", () => {
    for (const tokens of [[], [""], ["a~/b"], ["~1", "/", ""]]) {
      expect(decodePointer(encodePointer(tokens))).toEqual(tokens);
    }
    expect(encodePointer(["a~/b"])).toBe("/a~0~1b");
    expect(changes(payloads({ "a~/b": 1 }, { "a~/b": "1" })))
      .toEqual([["/a~0~1b", "type-changed"]]);
    expect(() => decodePointer("/~2")).toThrow();
  });
  it("treats prototype names literally during inference, comparison and ref lookup", () => {
    const prototypeBefore = Object.getOwnPropertyDescriptors(Object.prototype);
    const before = JSON.parse('{"__proto__":1,"constructor":1}');
    const after = JSON.parse('{"constructor":"1","__proto__":"1"}');
    expect(changes(payloads(before, after))).toEqual([
      ["/__proto__", "type-changed"], ["/constructor", "type-changed"],
    ]);
    const defs = JSON.parse('{"__proto__":{"type":"integer"},"a~/b":{"type":"string"}}');
    expect(schemas({ $defs: defs, $ref: "#/$defs/__proto__" }, integer).verdict).toBe("safe");
    expect(schemas({ $defs: defs, $ref: "#/$defs/a~0~1b" }, integer).verdict).toBe("breaking");
    expect(schemas({ $defs: {}, $ref: "#/$defs/constructor" }, string).verdict).toBe("incomplete");
    expect(Object.getOwnPropertyDescriptors(Object.prototype)).toEqual(prototypeBefore);
    expect(Object.hasOwn(before, "__proto__")).toBe(true);
  });
  it.each([{ $ref: "other.json" }, { $ref: "#" }, { $ref: "#/missing" },
    { pattern: "x" }, { type: "unknown" }, { oneOf: [] }])(
    "diagnoses unsupported, malformed or unresolved input %j", schema => {
      expect(schemas(schema, string)).toMatchObject({
        verdict: "incomplete", diagnostics: [{ kind: "incomplete-analysis", side: "baseline" }],
      });
    });
  it("is invariant under object-key permutation", () => {
    expect(payloads({ b: 1, a: 2 }, { a: "2", b: null }))
      .toEqual(payloads({ a: 2, b: 1 }, { b: null, a: "2" }));
  });
});

describe("recursive and bounded comparisons", () => {
  it("grounds a self reference through its own allOf constraint", () => {
    const schema = { $ref: "#", allOf: [integer] };
    const equivalent = { verdict: "safe", findings: [], diagnostics: [] };
    expect(schemas(schema, integer)).toMatchObject(equivalent);
    expect(schemas(integer, schema)).toMatchObject(equivalent);
  });
  it("diagnoses a self-referential allOf branch alongside a concrete sibling", () => {
    const loop = { $ref: "#/$defs/L" };
    const report = schemas(string, { $defs: { L: loop }, allOf: [loop, string] });
    expect(report).toMatchObject({
      verdict: "incomplete",
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ kind: "incomplete-analysis", message: expect.stringMatching(/cycl/i) }),
      ]),
    });
  });
  it("locates member changes inside the intersection of a reference and its siblings", () => {
    const schema = (tag: typeof string) => ({
      $defs: { node: object({ children: { type: "array", items: { $ref: "#" } } }) },
      $ref: "#/$defs/node", properties: { tag }, required: ["tag"],
    });
    expect(changes(schemas(schema(string), schema(integer)))).toEqual([["/tag", "type-changed"]]);
    // A referenced closed object still forbids properties declared only by a sibling.
    expect(schemas(false, { ...schema(string), $defs: { node: { type: "object", additionalProperties: false } } }).verdict)
      .toBe("safe");
  });
  it("distinguishes productive recursion from cycles requiring an infinite JSON tree", () => {
    const chain = object({ next: { $ref: "#" } });
    expect(schemas(false, chain)).toMatchObject({ verdict: "safe", findings: [] });
    expect(schemas(chain, object({ next: { $ref: "#" } }, [])).verdict).toBe("breaking");
  });
  it("omits changes to unreachable members", () => {
    const blocked = (extra: object) => object({ impossible: false, ...extra });
    expect(schemas(blocked({}), blocked({ name: string }))).toMatchObject({ verdict: "safe", findings: [] });
  });
  it("reports exhaustion of the schema combination budget deterministically", () => {
    const large = { anyOf: Array.from({ length: 300 }, (_, i) => ({ const: i })) };
    const report = schemas(integer, large);
    expect(report).toMatchObject({ verdict: "incomplete", diagnostics: [{ kind: "incomplete-analysis" }] });
    expect(schemas(integer, large)).toEqual(report);
  });
  it("supports percent-encoded reference fragments and coexisting enum and const", () => {
    const schema = { $defs: { "a b": { type: "string", enum: ["a", "b"], const: "a" } }, $ref: "#/$defs/a%20b" };
    expect(schemas(schema, { const: "a" })).toMatchObject({ verdict: "safe", findings: [] });
    expect(schemas(schema, { const: "b" }).verdict).toBe("breaking");
  });
});

describe("finding precision", () => {
  it("reports a newly required unlisted property alongside a sibling type change", () => {
    const before = object({ x: integer }, []);
    const after = object({ x: string }, ["y"]);
    expect(changes(schemas(before, after))).toEqual(expect.arrayContaining([
      ["/x", "type-changed"], ["/y", "property-required"],
    ]));
  });
  it("locates narrowing of an unconstrained member at that member", () => {
    expect(changes(schemas(object({ value: true }), object({ value: string }))))
      .toEqual([["/value", "type-narrowed"]]);
  });
  it("separates widening at a reachable path from changes under an impossible object", () => {
    const before = object({ locked: object({ amount: integer }), id: integer }, ["id"]);
    const after = object({ locked: object({ amount: string, impossible: false }), id: string }, ["id"]);
    const breaking = schemas(before, after).findings.filter(f => f.severity === "breaking");
    expect(breaking.map(f => f.pointer)).toEqual(["/id"]);
  });
  it("summarizes what changed between unions with the same number of branches", () => {
    const { findings } = schemas({ oneOf: [integer, string] }, { oneOf: [integer, { type: "boolean" }] });
    expect(findings[0].baseline).toContain("string");
    expect(findings[0].candidate).toContain("boolean");
  });
});

it("keeps ordinary narrowing safe when a oneOf branch is independently impossible", () => {
  expect(schemas(string, { oneOf: [false] }).verdict).toBe("safe");
  expect(schemas(string, { type: "null", oneOf: [string, string] }).verdict).toBe("safe");
});

it("diagnoses non-JSON schema objects", () => {
  expect(schemas(new Map(), string).verdict).toBe("incomplete");
});

it("checks sibling assertions even when a local reference points directly back to itself", () => {
  const direct = (value: typeof string) => ({ $ref: "#", ...object({ value }) });
  expect(schemas(direct(string), direct(string))).toMatchObject({ verdict: "safe", findings: [], diagnostics: [] });
  expect(changes(schemas(direct(integer), direct(string)))).toEqual([["/value", "type-changed"]]);
  expect(schemas({ oneOf: [{ $ref: "#" }, integer] }, integer).verdict).toBe("incomplete");
});

it("reports the affected side and escaped source pointer for unsupported assertions", () => {
  const report = schemas(true, object({ "a~/b": { minLength: 2 } }));
  expect(report).toMatchObject({
    verdict: "incomplete", diagnostics: [{ side: "candidate", pointer: "/properties/a~0~1b/minLength" }],
  });
});

it("respects additional-property schemas across unnamed and explicitly named members", () => {
  const strings = { type: "object", additionalProperties: string };
  expect(schemas(strings, object({ x: integer })).verdict).toBe("breaking");
  expect(schemas(strings, { ...object({ x: string }), additionalProperties: false }).verdict).toBe("safe");
  expect(schemas({ anyOf: [strings, { ...strings, additionalProperties: integer }] },
    { ...strings, additionalProperties: { anyOf: [string, integer] } }).verdict).toBe("breaking");
});
