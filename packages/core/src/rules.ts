export interface ConsumerRule {
  /** Rooted path with dot members, quoted bracket members, or array indexes. */
  readonly path: string;
  /** JSON type, numeric comparison, or a pipe-separated union such as "string | null". */
  readonly predicate: string;
  /** Rules are required by default. Optional rules still test present values. */
  readonly required?: boolean;
}

export interface Consumer {
  readonly name: string;
  readonly rules: readonly ConsumerRule[];
}

export interface FixturePair {
  readonly baseline: unknown;
  readonly candidate: unknown;
}

export type Observation =
  | { readonly status: "missing" }
  | { readonly status: "present"; readonly value: unknown };

export type RuleOutcome = Observation & { readonly passed: boolean };

type PathToken = { readonly kind: "member" | "index"; readonly key: string };
export type RuleType = "array" | "boolean" | "integer" | "null" | "number" | "object" | "string";
type Operator = ">" | ">=" | "<" | "<=";
export type Predicate =
  | { readonly type: RuleType; readonly bound?: undefined }
  | { readonly type: "integer" | "number"; readonly bound: number; readonly operator: Operator };

export interface CompiledRule {
  readonly tokens: readonly PathToken[];
  readonly predicates: readonly Predicate[];
  readonly required: boolean;
}

const memberName = /[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*/uy;
const arrayIndex = /(?:0|[1-9][0-9]*)\]/y;
const typeNames = /^(array|boolean|integer|null|number|object|string)$/;
const comparison = /^(integer|number)\s*(>=|<=|>|<)\s*(-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)$/;

function quotedMember(path: string, start: number): { key: string; end: number } | undefined {
  const quote = path[start];
  let json = '"';
  for (let i = start + 1; i < path.length; i++) {
    const char = path[i];
    if (char === quote) {
      try { return { key: JSON.parse(json + '"') as string, end: i + 1 }; }
      catch { return undefined; }
    }
    if (char === "\\") {
      const next = path[++i];
      if (next === undefined) return undefined;
      json += next === "'" && quote === "'" ? "'" : "\\" + next;
    } else {
      json += char === '"' ? '\\"' : char;
    }
  }
}

function parsePath(path: string): PathToken[] | undefined {
  if (!path.startsWith("$")) return undefined;
  const tokens: PathToken[] = [];
  let position = 1;
  while (position < path.length) {
    const marker = path[position++];
    if (marker === ".") {
      memberName.lastIndex = position;
      const match = memberName.exec(path);
      if (!match) return undefined;
      tokens.push({ kind: "member", key: match[0] });
      position = memberName.lastIndex;
    } else if (marker === "[") {
      if (path[position] === '"' || path[position] === "'") {
        const member = quotedMember(path, position);
        if (!member || path[member.end] !== "]") return undefined;
        tokens.push({ kind: "member", key: member.key });
        position = member.end + 1;
      } else {
        arrayIndex.lastIndex = position;
        const match = arrayIndex.exec(path);
        if (!match) return undefined;
        tokens.push({ kind: "index", key: match[0].slice(0, -1) });
        position = arrayIndex.lastIndex;
      }
    } else {
      return undefined;
    }
  }
  return tokens;
}

export function compileRule(rule: ConsumerRule): CompiledRule | string {
  const tokens = parsePath(rule.path);
  if (!tokens) return "Unsupported path " + JSON.stringify(rule.path);
  const predicates: Predicate[] = [];
  for (const alternative of rule.predicate.split("|")) {
    const source = alternative.trim();
    if (typeNames.test(source)) {
      predicates.push({ type: source as RuleType });
      continue;
    }
    const match = comparison.exec(source);
    if (!match || !Number.isFinite(Number(match[3]))) {
      return "Unsupported predicate " + JSON.stringify(rule.predicate);
    }
    predicates.push({
      type: match[1] as "integer" | "number",
      operator: match[2] as Operator,
      bound: Number(match[3]),
    });
  }
  return { tokens, predicates, required: rule.required ?? true };
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const maxArrayIndex = 4_294_967_294;

export function matchesPredicate(value: unknown, predicate: Predicate): boolean {
  switch (predicate.type) {
    case "null": return value === null;
    case "object": return isObject(value);
    case "array": return Array.isArray(value);
    case "boolean": return typeof value === "boolean";
    case "string": return typeof value === "string";
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (predicate.type === "integer" && !Number.isInteger(value)) return false;
  if (predicate.bound === undefined) return true;
  switch (predicate.operator) {
    case ">": return value > predicate.bound;
    case ">=": return value >= predicate.bound;
    case "<": return value < predicate.bound;
    case "<=": return value <= predicate.bound;
  }
}

export function evaluateRule(value: unknown, rule: CompiledRule): RuleOutcome {
  for (const { kind, key } of rule.tokens) {
    const container = kind === "index"
      ? Array.isArray(value) && Number(key) <= maxArrayIndex
      : isObject(value);
    if (!container || !Object.hasOwn(value as object, key)) {
      return Object.freeze({ status: "missing", passed: !rule.required });
    }
    value = (value as Record<string, unknown>)[key];
  }
  return Object.freeze({
    status: "present",
    value,
    passed: rule.predicates.some(predicate => matchesPredicate(value, predicate)),
  });
}
