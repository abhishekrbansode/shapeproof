import { member } from "./pointer.js";
import { compileRule, maxArrayIndex, type Consumer, type FixturePair, type Predicate } from "./rules.js";
import { Budget, Incomplete, record } from "./schema.js";

export interface SynthesisIssue {
  readonly snippet: "guard-and-test" | "test";
  readonly message: string;
  readonly ruleIndex?: number;
  readonly path?: string;
  readonly side?: "baseline" | "candidate";
}

export interface FixSnippets {
  readonly consumer: string;
  readonly guard: string | null;
  readonly regressionTest: string | null;
  readonly issues: readonly SynthesisIssue[];
}

function literal(value: string): string {
  return JSON.stringify(value).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

function predicateSchema(predicate: Predicate): string {
  switch (predicate.type) {
    case "object": return `z.custom(value => ${isObjectExpression("value")})`;
    case "array": return "z.custom(Array.isArray)";
    case "boolean": return "z.boolean()";
    case "string": return "z.string()";
    case "null": return "z.null()";
  }
  // Zod's int() can enforce safe integers, whereas the rule accepts every
  // finite integral number that JavaScript represents.
  let schema = "z.number().finite()";
  const positive = predicate.bound === 0 && predicate.operator === ">";
  if (positive) schema += ".positive()";
  if (predicate.type === "integer") schema += ".refine(Number.isInteger)";
  if (predicate.bound === undefined || positive) return schema;
  return schema + `.refine(value => value ${predicate.operator} ${predicate.bound})`;
}

function isObjectExpression(value: string): string {
  return `${value} !== null && typeof ${value} === "object" && !Array.isArray(${value})`;
}

function fixtureLiteral(value: unknown): string {
  const ancestors = new Set<object>();
  const budget = new Budget();
  function serialize(input: unknown, path: string, depth: number): string {
    budget.enter(path, depth);
    if (typeof input === "string") return literal(input);
    if (input === null || typeof input === "boolean") return String(input);
    if (typeof input === "number" && Number.isFinite(input)) return Object.is(input, -0) ? "-0" : String(input);
    if (!Array.isArray(input) && !record(input)) throw new Incomplete(path, "Fixture contains a non-JSON value");
    if (ancestors.has(input)) throw new Incomplete(path, "Fixture contains a cycle");
    ancestors.add(input);
    const child = (key: string) => {
      const childPath = member(path, key);
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor || !Object.hasOwn(descriptor, "value")) {
        throw new Incomplete(childPath, "Fixture contains an accessor or sparse array index");
      }
      return serialize(descriptor.value, childPath, depth + 1);
    };
    let result: string;
    if (Array.isArray(input)) {
      const entries: string[] = [];
      for (let index = 0; index < input.length; index++) entries.push(child(String(index)));
      result = "[" + entries.join(",") + "]";
    } else {
      result = "{" + Object.getOwnPropertyNames(input).sort().map(key => literal(key) + ":" + child(key)).join(",") + "}";
    }
    ancestors.delete(input);
    return result;
  }
  return `JSON.parse(${literal(serialize(value, "", 0))})`;
}

const guardImport = 'import { z } from "zod";\n';

export function synthesizeFix(consumer: Consumer, fixtures?: FixturePair): FixSnippets {
  const issues: SynthesisIssue[] = [];
  const rules: string[] = [];
  for (const [ruleIndex, rule] of consumer.rules.entries()) {
    const result = compileRule(rule);
    if (typeof result === "string") {
      issues.push(Object.freeze({ snippet: "guard-and-test", ruleIndex, path: rule.path, message: result }));
      continue;
    }
    const path = result.tokens.map(({ kind, key }) => `[${literal(kind)}, ${literal(key)}]`).join(", ");
    const schemas = result.predicates.map(predicateSchema);
    const schema = schemas.length === 1 ? schemas[0] : `z.union([${schemas.join(", ")}])`;
    rules.push(`  { path: [${path}], required: ${result.required}, schema: ${schema}, label: ${literal(rule.path + ": " + rule.predicate)} },`);
  }

  let guard: string | null = null;
  let regressionTest: string | null = null;
  if (!issues.length) {
    const body = `
const rules: ReadonlyArray<{
  path: ReadonlyArray<readonly ["member" | "index", string]>;
  required: boolean;
  schema: z.ZodType;
  label: string;
}> = [
${rules.join("\n")}
];

export const consumerGuard = z.unknown().superRefine((fixture, ctx) => {
  for (const rule of rules) {
    let value = fixture;
    let present = true;
    for (const [kind, key] of rule.path) {
      const container = kind === "index"
        ? Array.isArray(value) && Number(key) <= ${maxArrayIndex}
        : ${isObjectExpression("value")};
      if (!container || !Object.hasOwn(value as object, key)) {
        present = false;
        break;
      }
      value = (value as Record<string, unknown>)[key];
    }
    if (present ? !rule.schema.safeParse(value).success : rule.required) {
      ctx.addIssue({
        code: "custom",
        path: rule.path.map(([kind, key]) => kind === "index" ? Number(key) : key),
        message: rule.label,
      });
    }
  }
});
`;
    guard = guardImport + body;
    if (fixtures) {
      const serialized: string[] = [];
      for (const side of ["baseline", "candidate"] as const) {
        try {
          serialized.push(fixtureLiteral(fixtures[side]));
        } catch (error) {
          if (!(error instanceof Incomplete)) throw error;
          issues.push(Object.freeze({ snippet: "test", side, path: error.pointer, message: error.message }));
        }
      }
      if (!issues.length) {
        regressionTest = `import { expect, it } from "vitest";\n${guardImport}${body}
const baseline = ${serialized[0]};
const candidate = ${serialized[1]};

it(${literal(consumer.name + " contract holds before and after the change")}, () => {
  expect(consumerGuard.safeParse(baseline).success, "Baseline fixture").toBe(true);
  expect(consumerGuard.safeParse(candidate).success, "Candidate fixture").toBe(true);
});
`;
      }
    }
  }
  return Object.freeze({ consumer: consumer.name, guard, regressionTest, issues: Object.freeze(issues) });
}
