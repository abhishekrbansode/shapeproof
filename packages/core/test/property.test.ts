import { deepStrictEqual } from "node:assert";
import { expect, it } from "vitest";
import { analyzeContracts, decodePointer, diffContracts, encodePointer } from "../src/index.js";

type PickInt = (size: number) => number;

function random(seed: number): PickInt {
  return size => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * size);
  };
}

const prototype = Object.prototype;
const descriptors = Object.getOwnPropertyDescriptors(prototype);
const keys = Reflect.ownKeys(prototype);
const parent = Object.getPrototypeOf(prototype);
const extensible = Object.isExtensible(prototype);

function checkPrototype() {
  expect(Object.getPrototypeOf(prototype)).toBe(parent);
  expect(Object.isExtensible(prototype)).toBe(extensible);
  try {
    deepStrictEqual(Reflect.ownKeys(prototype), keys);
    for (const key of keys) {
      deepStrictEqual(Object.getOwnPropertyDescriptor(prototype, key), Reflect.get(descriptors, key));
    }
  } catch (error) {
    // Restore descriptors before trying a smaller input. A previous case's
    // pollution must not make unrelated shrink candidates appear to fail.
    for (const key of Reflect.ownKeys(prototype)) {
      if (!Object.hasOwn(descriptors, key)) Reflect.deleteProperty(prototype, key);
    }
    Object.defineProperties(prototype, descriptors);
    throw error;
  }
}

// Shrink the generator's choices so dependent values (e.g. a ref and its
// target) stay valid. Accept a reduction only when the property still fails.
function shrink<T>(choices: number[], generate: (pick: PickInt) => T, verify: (a: T, b: T) => void) {
  const replay = () => {
    let i = 0;
    // Reducing an arity can change the range and number of subsequent draws.
    return generate(size => (choices[i++] ?? 0) % size);
  };
  let changed;
  do {
    changed = false;
    for (const [i, prior] of choices.entries()) {
      if (prior === 0) continue;
      for (const smaller of new Set([0, Math.floor(prior / 2)])) {
        choices[i] = smaller;
        try {
          verify(replay(), replay());
        } catch {
          changed = true;
          break;
        }
        choices[i] = prior;
      }
    }
  } while (changed);
  return replay();
}

// Each case can be replayed directly by initializing random with its printed seed.
function property<T>(name: string, firstSeed: number, generate: (pick: PickInt) => T,
  check: (input: T) => unknown) {
  const verify = (original: T, replay: T) => {
    try {
      expect(JSON.stringify(check(original))).toBe(JSON.stringify(check(replay)));
    } finally {
      checkPrototype();
    }
  };
  it(name, () => {
    for (let i = 0; i < 64; i++) {
      const seed = (firstSeed + Math.imul(i, 0x9e3779b9)) >>> 0;
      const choices: number[] = [];
      const draw = random(seed);
      const input = generate(size => {
        const choice = draw(size);
        choices.push(choice);
        return choice;
      });
      try {
        verify(input, generate(random(seed)));
      } catch (cause) {
        const smallest = shrink(choices, generate, verify);
        throw new Error(`seed=0x${seed.toString(16).padStart(8, "0")} case=${i}\n` +
          `shrunk counterexample=${JSON.stringify(smallest)}`, { cause });
      }
    }
  });
}

const names = ["__proto__", "constructor", "toString", "a~/b", "", "雪"];
const tokens = [...names, "~", "/", "~0", "~1", "💠", "\u0000", "e\u0301"];

function token(pick: PickInt): string {
  if (pick(2) === 0) return tokens[pick(tokens.length)];
  return Array.from({ length: pick(9) }, () => {
    switch (pick(3)) {
      case 0: return tokens[pick(tokens.length)];
      case 1: return String.fromCharCode(pick(0x10000));
      default: return String.fromCodePoint(pick(0x110000));
    }
  }).join("");
}

property("round-trips RFC 6901 tokens at arbitrary path depths", 0x6901,
  pick => Array.from({ length: pick(9) }, () => token(pick)),
  path => {
    const pointer = encodePointer(path);
    // Independent character-wise encoding also catches mutually inverse but
    // nonstandard encoder/decoder pairs.
    const expected = path.map(s => "/" + s.replace(/[~/]/g, c => c === "~" ? "~0" : "~1")).join("");
    expect(pointer).toBe(expected);
    expect(decodePointer(pointer)).toEqual(path);
    return pointer;
  });

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function fields(pick: PickInt, depth: number): Record<string, Json> {
  const available = [...names];
  return Object.fromEntries(Array.from({ length: 1 + pick(3) }, () => {
    const [key] = available.splice(pick(available.length), 1);
    return [key, value(pick, depth)];
  }));
}

function value(pick: PickInt, depth: number): Json {
  switch (pick(depth ? 6 : 4)) {
    case 0: return null;
    case 1: return pick(2) === 0;
    case 2: return pick(64);
    case 3: return token(pick);
    case 4: return fields(pick, depth - 1);
    default: return Array.from({ length: 1 + pick(2) }, () => value(pick, depth - 1));
  }
}

function reordered(input: Json, order: "reverse" | "sorted"): Json {
  if (Array.isArray(input)) return input.map(item => reordered(item, order));
  if (input === null || typeof input !== "object") return input;
  const keys = Object.keys(input);
  if (order === "reverse") keys.reverse();
  else keys.sort();
  return Object.fromEntries(keys.map(key => [key, reordered(input[key], order)]));
}

property("preserves complete serialized reports and observed values under key permutation", 0xc0ffee,
  pick => {
    const payload = () => ({ rows: [fields(pick, 2)], ...fields(pick, 1) });
    return { baseline: payload(), candidate: payload() };
  },
  ({ baseline, candidate }) => {
    const reports = (left: Json, right: Json) => {
      const before = { payload: left };
      const after = { payload: right };
      const consumers = [{ name: "reader", rules: [{ path: "$", predicate: "object" }] }];
      const diff = diffContracts(before, after);
      const analysis = analyzeContracts(before, after, { consumers });
      expect(diff.diagnostics).toEqual([]);
      const [rule] = analysis.impact.consumers[0].rules;
      for (const [side, payload] of [["baseline", left], ["candidate", right]] as const) {
        const observation = rule[side];
        expect(observation?.status).toBe("present");
        expect(JSON.stringify(observation?.status === "present" && observation.value))
          .toBe(JSON.stringify(reordered(payload, "sorted")));
      }
      return [JSON.stringify(diff), JSON.stringify(analysis)];
    };
    const original = reports(baseline, candidate);
    expect(reports(reordered(baseline, "reverse"), reordered(candidate, "reverse"))).toEqual(original);
    return original;
  });

function compare(before: unknown, after: unknown) {
  return diffContracts({ schema: before }, { schema: after });
}

property("is reflexive on bounded recursive schemas with supported constraints", 0x1d3a,
  pick => {
    const name = names[pick(names.length)];
    const ref = { $ref: "#" + encodePointer(["$defs", name]) };
    const type = (["string", "integer", "boolean"] as const)[pick(3)];
    const literal = { const: { string: "", integer: 0, boolean: false }[type] };
    const branch = { type };
    const nullable = pick(2) ? { anyOf: [branch, { type: "null" }] } : branch;
    const node = {
      type: "object",
      properties: {
        [name]: { oneOf: [nullable, literal] },
        next: pick(2) ? ref : { type: "array", items: ref },
      },
      additionalProperties: [false, true, { type }][pick(3)],
    };
    return { $ref: ref.$ref, $defs: { [name]: { allOf: [node, { required: pick(2) ? [name] : [] }] } } };
  },
  schema => {
    const report = compare(schema, schema);
    expect(report).toMatchObject({ verdict: "safe", findings: [], diagnostics: [] });
    return report;
  });

function memberSchema(key: string, field: unknown, required: boolean) {
  return { type: "object", properties: { [key]: field }, required: required ? [key] : [] };
}

property("distinguishes narrowing an overlapping union from a required oneOf collapse", 0x0a110f,
  pick => {
    const pool = [null, false, true, "leaf", 7];
    const [common] = pool.splice(pick(pool.length), 1);
    const branches = Array.from({ length: 2 + pick(2) }, () => ({
      enum: [common, ...pool.filter(() => pick(2))],
    }));
    return { branches, position: ["root", "required", "optional"][pick(3)], key: names[pick(names.length)] };
  },
  ({ branches, position, key }) => {
    const wrap = (union: unknown) => position === "root" ? union : memberSchema(key, union, position === "required");
    const broad = wrap({ anyOf: branches });
    const narrow = wrap({ oneOf: branches });
    const counts = new Map<unknown, number>();
    for (const branch of branches) {
      for (const item of branch.enum) counts.set(item, (counts.get(item) ?? 0) + 1);
    }
    const collapse = position !== "optional" && ![...counts.values()].includes(1);
    const report = compare(broad, narrow);
    expect(report.diagnostics).toEqual([]);
    expect(report.verdict).toBe(collapse ? "breaking" : "safe");
    expect(report.findings.filter(f => f.severity === "breaking").map(f => [f.pointer, f.kind]))
      .toEqual(collapse ? [[position === "root" ? "" : encodePointer([key]), "union-empty"]] : []);
    // The common literal witnesses strict widening in the reverse direction.
    const reverse = compare(narrow, broad);
    expect(reverse).toMatchObject({ verdict: "breaking", diagnostics: [] });
    return [report, reverse];
  });

property("distinguishes allowing null from allowing a missing member and their inverses", 0x0b5e17,
  pick => ({
    key: names[pick(names.length)], type: ["integer", "string", "boolean"][pick(3)],
    required: Boolean(pick(2)), nullable: Boolean(pick(2)),
  }),
  ({ key, type, required, nullable }) => {
    const narrow = { type };
    const wide = { type: [type, "null"] };
    const field = nullable ? wide : narrow;
    const changes = [
      [memberSchema(key, narrow, required), memberSchema(key, wide, required), "null-allowed"],
      [memberSchema(key, field, true), memberSchema(key, field, false), "property-optional"],
    ] as const;
    return changes.map(([before, after, kind]) => {
      const widening = compare(before, after);
      expect(widening).toMatchObject({ verdict: "breaking", diagnostics: [] });
      expect(widening.findings.filter(f => f.severity === "breaking").map(f => [f.pointer, f.kind]))
        .toEqual([[encodePointer([key]), kind]]);
      const narrowing = compare(after, before);
      expect(narrowing).toMatchObject({ verdict: "safe", diagnostics: [] });
      return [widening, narrowing];
    });
  });
