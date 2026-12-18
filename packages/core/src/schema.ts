import { decodePointer, member } from "./pointer.js";

export const types = ["array", "boolean", "integer", "null", "number", "object", "string"] as const;
export type JsonType = typeof types[number];
export type Scalar = string | number | null | boolean;
export const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" &&
  (Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value) === Object.prototype);
export const jsonType = (value: unknown): JsonType | undefined => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number" && Number.isFinite(value)) return Number.isInteger(value) ? "integer" : "number";
  if (typeof value === "string" || typeof value === "boolean") return typeof value as JsonType;
  if (record(value)) return "object";
};

export class Incomplete extends Error {
  constructor(readonly pointer: string, message: string) { super(message); }
}

export class Budget {
  private remaining = 500_000;
  spend(pointer: string, count = 1) {
    this.remaining -= count;
    if (this.remaining < 0) throw new Incomplete(pointer, "Analysis work limit exceeded");
  }
  enter(pointer: string, depth: number) {
    this.spend(pointer);
    if (depth > 128) throw new Incomplete(pointer, "Analysis depth limit exceeded");
  }
}

export class Node {
  types?: Set<JsonType>;
  literals?: Set<Scalar>;
  readonly properties = new Map<string, Node>();
  readonly required = new Set<string>();
  additional?: Node;
  items?: Node;
  ref?: Node;
  readonly groups: { kind: "anyOf" | "oneOf" | "allOf"; branches: Node[] }[] = [];
  constructor(readonly id: number, readonly pointer: string) {}
}

function hasConcreteConstraints(n: Node): boolean {
  return !!(n.types || n.literals || n.properties.size || n.required.size || n.additional || n.items ||
    n.groups.some(g => g.kind !== "allOf"));
}

function* conjuncts(n: Node): Iterable<Node> {
  if (n.ref) yield n.ref;
  for (const group of n.groups) if (group.kind === "allOf") yield* group.branches;
}

// Only constraints reachable from the cycle itself can ground it. A sibling
// of the reference that led into the cycle may belong to a different schema.
function cycleHasConstraint(start: Node, budget: Budget): boolean {
  const reachable = new Set([start]);
  for (const node of reachable) {
    if (hasConcreteConstraints(node)) return true;
    for (const child of conjuncts(node)) {
      budget.spend(node.pointer);
      reachable.add(child);
    }
  }
  return false;
}

export class Graph {
  readonly any = new Node(0, "");
  readonly never = new Node(1, "");
  private nextId = 2;
  constructor() { this.never.types = new Set(); }

  // Keep sibling constraints in force when testing whether exclusivity alone
  // eliminates all former matches. Children (including recursive targets) retain
  // their original semantics.
  inclusiveUnion(node: Node): Node {
    return { ...node, id: this.nextId++, groups: node.groups.map(g => ({ ...g, kind: "anyOf" })) };
  }

  read(document: unknown, budget: Budget): Node {
    const nodes = new Map<string, Node>();
    const visit = (raw: unknown, path: string, depth: number): Node => {
      budget.enter(path, depth);
      const cached = nodes.get(path);
      if (cached) return cached;
      if (typeof raw === "boolean") return raw ? this.any : this.never;
      if (!record(raw)) throw new Incomplete(path, "Expected an object or boolean schema");
      const node = new Node(this.nextId++, path);
      nodes.set(path, node);
      for (const key of Object.keys(raw).sort()) {
        const p = member(path, key);
        const value = raw[key];
        const invalid = () => new Incomplete(p, "Invalid or unsupported " + key);
        budget.spend(p);
        switch (key) {
          case "$schema":
            if (value !== "https://json-schema.org/draft/2020-12/schema") throw invalid();
            break;
          case "$defs": case "definitions":
            if (!record(value)) throw invalid();
            break;
          case "title": case "description": case "$comment": case "examples": case "default":
            break;
          case "type": {
            const list = Array.isArray(value) ? value : [value];
            if (!list.length || list.length > types.length || !list.every(t => types.includes(t)) || new Set(list).size !== list.length) throw invalid();
            node.types = new Set(list);
            break;
          }
          case "enum": case "const": {
            const list = key === "const" ? [value] : value;
            if (!Array.isArray(list) || !list.length) throw invalid();
            const allowed = new Set<Scalar>();
            for (const literal of list) {
              budget.spend(p);
              if (literal !== null && typeof literal !== "string" && typeof literal !== "boolean" &&
                !(typeof literal === "number" && Number.isFinite(literal))) throw invalid();
              if (!node.literals || node.literals.has(literal)) allowed.add(literal);
            }
            node.literals = allowed;
            break;
          }
          case "required":
            if (!Array.isArray(value) || !value.every(v => typeof v === "string")) throw invalid();
            for (const name of value) {
              budget.spend(p);
              if (node.required.has(name)) throw invalid();
              node.required.add(name);
            }
            break;
          case "properties":
            if (!record(value)) throw invalid();
            for (const name of Object.keys(value).sort()) {
              node.properties.set(name, visit(value[name], member(p, name), depth + 1));
            }
            break;
          case "additionalProperties": node.additional = visit(value, p, depth + 1); break;
          case "items": node.items = visit(value, p, depth + 1); break;
          case "allOf": case "anyOf": case "oneOf":
            if (!Array.isArray(value) || !value.length) throw invalid();
            node.groups.push({ kind: key, branches: value.map((v, i) => visit(v, member(p, String(i)), depth + 1)) });
            break;
          case "$ref": {
            if (typeof value !== "string" || !value.startsWith("#")) throw invalid();
            let tokens: string[];
            try { tokens = decodePointer(decodeURIComponent(value.slice(1))); }
            catch { throw invalid(); }
            let target = document;
            let location = "";
            for (const token of tokens) {
              budget.spend(p);
              if (Array.isArray(target) && !/^(0|[1-9][0-9]*)$/.test(token)) throw invalid();
              if ((!record(target) && !Array.isArray(target)) || !Object.hasOwn(target, token)) {
                throw new Incomplete(p, "Unresolved local reference " + value);
              }
              target = (target as Record<string, unknown>)[token];
              location = member(location, token);
            }
            node.ref = visit(target, location, depth + 1);
            break;
          }
          default: throw new Incomplete(p, "Unsupported schema keyword " + key);
        }
      }
      return node;
    };
    return this.normalize(visit(document, "", 0), budget);
  }

  // $ref siblings and allOf are conjunctions. Distribute their object/array
  // constraints onto each child so findings retain the exact instance pointer.
  private normalize(root: Node, budget: Budget): Node {
    const merged = new Map<string, Node>();
    const intersect = (inputs: Node[], depth: number): Node => {
      const path = inputs[0]?.pointer ?? "";
      budget.enter(path, depth);
      const visited = new Set<Node>();
      const active = new Set<Node>();
      const terms: Node[] = [];
      const collectConjuncts = (n: Node, referenceDepth: number) => {
        for (const child of conjuncts(n)) collect(child, referenceDepth + 1);
      };
      const collect = (n: Node, referenceDepth: number): void => {
        if (active.has(n) && !cycleHasConstraint(n, budget)) {
          throw new Incomplete(n.pointer, "Reference cycle has no concrete constraints");
        }
        if (visited.has(n)) return;
        visited.add(n);
        budget.enter(path, referenceDepth);
        if (hasConcreteConstraints(n)) {
          terms.push(n);
          return;
        }
        active.add(n);
        collectConjuncts(n, referenceDepth);
        active.delete(n);
      };
      inputs.forEach(n => collect(n, 0));
      // A concrete term ends an unconstrained path. Expand its conjuncts from
      // a fresh path, including any further terms discovered during this loop.
      for (const term of terms) collectConjuncts(term, 0);
      if (!terms.length) return this.any;
      if (terms.includes(this.never)) return this.never;
      terms.sort((a, b) => a.id - b.id);
      const key = terms.map(n => n.id).join(",");
      const existing = merged.get(key);
      if (existing) return existing;
      const n = new Node(this.nextId++, path);
      merged.set(key, n);
      if (terms.some(t => t.types)) {
        n.types = new Set(types.filter(type => terms.every(t => !t.types || t.types.has(type) ||
          (type === "integer" && t.types.has("number")))));
      }
      const names = new Set<string>();
      for (const t of terms) {
        if (t.literals) n.literals = new Set([...t.literals].filter(v => !n.literals || n.literals.has(v)));
        for (const name of t.required) n.required.add(name);
        for (const name of t.properties.keys()) names.add(name);
        for (const { kind, branches } of t.groups) {
          if (kind !== "allOf") n.groups.push({ kind, branches: branches.map(b => intersect([b], depth + 1)) });
        }
      }
      const child = (select: (t: Node) => Node | undefined) => {
        budget.spend(path, terms.length);
        const children = terms.map(select).filter((v): v is Node => !!v);
        return children.length ? intersect(children, depth + 1) : undefined;
      };
      n.additional = child(t => t.additional);
      n.items = child(t => t.items);
      for (const name of names) {
        const property = child(t => t.properties.get(name) ?? t.additional);
        if (property) n.properties.set(name, property);
      }
      return n;
    };
    return intersect([root], 0);
  }
}

export function describe(n: Node, depth = 0): string {
  if (n.types?.size === 0) return "no values";
  const parts: string[] = [];
  if (n.types) parts.push([...n.types].filter(t => t !== "integer" || !n.types?.has("number")).sort().join(" | "));
  if (n.literals) parts.push([...n.literals].map(v => JSON.stringify(v)).sort().join(" | ") || "no values");
  for (const group of n.groups) {
    const branches = depth < 2 && group.branches.length <= 8
      ? group.branches.map(b => describe(b, depth + 1)).sort().join(", ")
      : group.branches.length + " branches";
    parts.push(group.kind + "(" + branches + ")");
  }
  if (n.ref) parts.push("$ref");
  if (!parts.length && (n.properties.size || n.required.size || n.additional)) parts.push("object constraints");
  if (!parts.length && n.items) parts.push("array constraints");
  return parts.join(" & ") || "any value";
}
