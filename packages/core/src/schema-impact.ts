import { Profiles } from "./profiles.js";
import { matchesPredicate, maxArrayIndex, type CompiledRule } from "./rules.js";
import { Budget, Graph, Incomplete, type Node, type Scalar } from "./schema.js";

export type SchemaRiskReason = "candidate-may-violate" | "candidate-schema-incomplete";

function scalarLiterals(root: Node): Set<Scalar> {
  const pending = new Set([root]);
  const seen = new Set<Node>();
  const literals = new Set<Scalar>();
  for (const node of pending) {
    seen.add(node);
    for (const literal of node.literals ?? []) literals.add(literal);
    const children = [
      ...node.properties.values(),
      ...node.groups.flatMap(group => group.branches),
      node.additional,
      node.items,
    ];
    for (const child of children) if (child && !seen.has(child)) pending.add(child);
    pending.delete(node);
  }
  return literals;
}

// Build a sufficient acceptance schema. Numeric bounds retain matching literal
// values, and optional indexes are tested against homogeneous items. Required
// indexes may be absent even when the item type is guaranteed.
function acceptanceSchema(rule: CompiledRule, literals: Set<Scalar>): unknown {
  const alternatives = rule.predicates.flatMap<unknown>(predicate => {
    if (predicate.bound === undefined) return [{ type: predicate.type }];
    const allowed = [...literals].filter(value => matchesPredicate(value, predicate));
    return allowed.length ? [{ enum: allowed }] : [];
  });
  let schema: unknown = alternatives.length ? { anyOf: alternatives } : false;
  for (const { kind, key } of [...rule.tokens].reverse()) {
    if (kind === "index") {
      schema = rule.required ? false : Number(key) <= maxArrayIndex ? { items: schema } : true;
    } else {
      const properties = { [key]: schema };
      schema = rule.required ? { type: "object", properties, required: [key] } : { properties };
    }
  }
  return schema;
}

export function schemaRiskEvaluator(schema: unknown): (rule: CompiledRule) => SchemaRiskReason | undefined {
  const graph = new Graph();
  try {
    const candidate = graph.read(schema, new Budget());
    const literals = scalarLiterals(candidate);
    return rule => {
      try {
        const budget = new Budget();
        const accepted = graph.read(acceptanceSchema(rule, literals), budget);
        if (new Profiles(budget).compare(accepted, candidate, "").wider) return "candidate-may-violate";
      } catch (error) {
        if (!(error instanceof Incomplete)) throw error;
        return "candidate-schema-incomplete";
      }
    };
  } catch (error) {
    if (!(error instanceof Incomplete)) throw error;
    return () => "candidate-schema-incomplete";
  }
}
