import { member } from "./pointer.js";
import { Budget, Incomplete, Node, jsonType, type JsonType, type Scalar } from "./schema.js";

// A profile has one bit per schema, set precisely when a single JSON value
// satisfies that schema. Keeping the joint matches preserves oneOf multiplicity
// and correlations between branches (including branches about the same member).
type Mask = bigint;
const bit = (i: number) => 1n << BigInt(i);
const maskFor = (nodes: Node[], test: (n: Node) => boolean) =>
  nodes.reduce((mask, n, i) => test(n) ? mask | bit(i) : mask, 0n);

class State {
  readonly outputs = new Set<Mask>();
  readonly byType = new Map<JsonType, Set<Mask>>();
  readonly parents = new Set<State>();
  readonly nodes: Node[] = [];
  readonly indices = new Map<Node, number>();
  readonly keys = new Set<string>();
  readonly literals = new Set<Scalar>([null, false, true]);
  constructor(readonly roots: Node[], budget: Budget, readonly path: string) {
    const active = new Set<Node>();
    const collect = (n: Node) => {
      budget.enter(path, active.size);
      if (this.indices.has(n)) return;
      if (active.has(n)) throw new Incomplete(path, "Reference cycle at the same instance location");
      active.add(n);
      for (const g of n.groups) for (const branch of g.branches) collect(branch);
      active.delete(n);
      if (this.nodes.length >= 256) throw new Incomplete(path, "Schema combination limit exceeded");
      this.indices.set(n, this.nodes.length);
      this.nodes.push(n);
      for (const key of n.properties.keys()) this.keys.add(key);
      for (const key of n.required) this.keys.add(key);
      for (const value of n.literals ?? []) this.literals.add(value);
    };
    for (const root of roots) collect(root);
  }
}

export interface Relation {
  wider: boolean;
  narrower: boolean;
  overlap: boolean;
  candidateViable: boolean;
  addsNull: boolean;
  addsType: boolean;
  widensObject: boolean;
  widensArray: boolean;
}

/** Least fixed point over finite JSON trees. A recursive schema becomes
 * inhabited only when its children have a reachable match (or a base case).
 * Parents are revisited only when a child gains a new membership profile. */
export class Profiles {
  private readonly states = new Map<string, State>();
  private readonly pending = new Set<State>();
  constructor(private readonly budget: Budget) {}

  private state(roots: Node[], path: string): State {
    const key = roots.map(n => n.id).join(",");
    let state = this.states.get(key);
    if (!state) {
      this.budget.spend(path);
      state = new State(roots, this.budget, path);
      this.states.set(key, state);
      this.pending.add(state);
    }
    return state;
  }

  compare(baseline: Node, candidate: Node, path: string): Relation {
    const pair = this.state([baseline, candidate], path);
    for (const state of this.pending) {
      this.pending.delete(state);
      const size = state.outputs.size;
      this.evaluate(state);
      if (state.outputs.size !== size) for (const parent of state.parents) this.pending.add(parent);
    }
    const accepts = (masks: Set<Mask>, flag: Mask) => [...masks].some(m => (m & flag) !== 0n);
    return {
      wider: pair.outputs.has(2n), narrower: pair.outputs.has(1n),
      overlap: pair.outputs.has(3n), candidateViable: accepts(pair.outputs, 2n),
      addsNull: pair.byType.get("null")?.has(2n) ?? false,
      widensObject: pair.byType.get("object")?.has(2n) ?? false,
      widensArray: pair.byType.get("array")?.has(2n) ?? false,
      addsType: [...pair.byType.values()].some(m => accepts(m, 2n) && !accepts(m, 1n)),
    };
  }

  private evaluate(state: State) {
    const { nodes, indices, path } = state;
    const all = bit(nodes.length) - 1n;
    const record = (type: JsonType, structural: Mask, literal?: Scalar) => {
      this.budget.spend(path, nodes.length);
      let matches = 0n;
      const accepted = (n: Node) => {
        const index = indices.get(n);
        if (index === undefined) throw new Incomplete(path, "Missing schema index");
        return (matches & bit(index)) !== 0n;
      };
      for (const [i, n] of nodes.entries()) {
        if (!(structural & bit(i))) continue;
        if (n.types && !n.types.has(type) && !(type === "integer" && n.types.has("number"))) continue;
        if (n.literals && (literal === undefined || !n.literals.has(literal))) continue;
        const pass = n.groups.every(({ kind, branches }) => {
          this.budget.spend(path, branches.length);
          if (kind === "allOf") return branches.every(accepted);
          if (kind === "anyOf") return branches.some(accepted);
          let count = 0;
          for (const branch of branches) if (accepted(branch)) count++;
          return count === 1;
        });
        if (pass) matches |= bit(i);
      }
      const result = maskFor(state.roots, accepted);
      state.outputs.add(result);
      let set = state.byType.get(type);
      if (!set) {
        set = new Set();
        state.byType.set(type, set);
      }
      set.add(result);
    };

    // All remaining scalars of the same type are indistinguishable to these schemas.
    for (const value of state.literals) {
      const type = jsonType(value);
      if (type) record(type, all, value);
    }
    for (const type of ["integer", "number", "string"] as const) record(type, all);

    // Project child profiles back onto the parents whose item/member they satisfy.
    const children = (constraint: (n: Node) => Node | undefined, childPath: string): Set<Mask> => {
      this.budget.spend(path, nodes.length);
      const selected = nodes.map(constraint);
      const roots = [...new Set(selected.filter((n): n is Node => !!n))];
      if (!roots.length) return new Set([all]);
      const child = this.state(roots, childPath);
      child.parents.add(state);
      const indices = new Map(roots.map((n, i) => [n, i]));
      const choices = new Set<Mask>();
      for (const output of child.outputs) {
        this.budget.spend(path, nodes.length);
        choices.add(maskFor(nodes, n => {
          const c = constraint(n);
          if (!c) return true;
          const index = indices.get(c);
          if (index === undefined) throw new Incomplete(path, "Missing child schema index");
          return (output & bit(index)) !== 0n;
        }));
      }
      return choices;
    };
    const combine = (left: Set<Mask>, right: Set<Mask>): Set<Mask> => {
      const result = new Set<Mask>();
      this.budget.spend(path, left.size * right.size);
      for (const a of left) for (const b of right) result.add(a & b);
      return result;
    };
    // Zero or more independent values, e.g. mixed array items or extra members.
    const repeat = (choices: Set<Mask>) => {
      const results = new Set([all]);
      for (const existing of results) {
        this.budget.spend(path, choices.size);
        for (const choice of choices) results.add(existing & choice);
      }
      return results;
    };
    for (const mask of repeat(children(n => n.items, member(path, "0")))) record("array", mask);

    let objects = repeat(children(n => n.additional, path));
    for (const key of state.keys) {
      const choices = children(n => n.properties.get(key) ?? n.additional, member(path, key));
      choices.add(maskFor(nodes, n => !n.required.has(key)));
      objects = combine(objects, choices);
    }
    for (const mask of objects) record("object", mask);
  }
}
