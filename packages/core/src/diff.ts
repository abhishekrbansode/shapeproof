import { infer } from "./infer.js";
import { member } from "./pointer.js";
import { Profiles } from "./profiles.js";
import type { AnalysisReport, ContractInput, ContractSummary, Diagnostic, Finding, FindingKind } from "./report.js";
import { Budget, describe, Graph, Incomplete, Node, record } from "./schema.js";

export const getEngineVersion = (): string => "0.1.0";

function compare(baseline: Node, candidate: Node, graph: Graph, budget: Budget): Finding[] {
  const profiles = new Profiles(budget);
  const findings: Finding[] = [];
  const active = new Set<string>();
  const walk = (before: Node, after: Node, pointer: string, allowWidening: boolean, requiredPosition: boolean) => {
    const key = before.id + ":" + after.id;
    budget.enter(pointer, active.size);
    if (active.has(key)) return;
    const relation = profiles.compare(before, after, pointer);
    if (!relation.wider && !relation.narrower) return;
    const add = (kind: FindingKind, severity: Finding["severity"], p = pointer,
      left = describe(before), right = describe(after)) => {
      if (severity === "breaking" && kind !== "union-empty" && !allowWidening) return;
      findings.push(Object.freeze({ kind, severity, pointer: p, baseline: left, candidate: right }));
    };
    const breaking = relation.wider;
    const severity = breaking ? "breaking" : "safe";
    const union = before.groups.length > 0 || after.groups.length > 0;
    const losesViability = requiredPosition && !relation.candidateViable && relation.narrower;
    if (losesViability && after.groups.some(g => g.kind === "oneOf") &&
        profiles.compare(before, graph.inclusiveUnion(after), pointer).overlap) {
      add("union-empty", "breaking");
      return;
    }
    if (union || before.literals || after.literals) {
      if (relation.addsNull) add("null-allowed", "breaking");
      else if (union) add(breaking ? "union-widened" : "union-narrowed", severity);
      else add(breaking ? "constraint-widened" : "constraint-narrowed", severity);
      return;
    }
    const allows = (node: Node, type: "object" | "array") => !node.types || node.types.has(type);
    const objects = allows(before, "object") && allows(after, "object");
    const arrays = allows(before, "array") && allows(after, "array");
    if (relation.addsNull) add("null-allowed", "breaking");
    else if (relation.addsType) add("type-changed", "breaking");
    else if (relation.narrower && describe(before) !== describe(after) && after.types) {
      add("type-narrowed", "safe");
    }
    if (!objects && !arrays) return;
    active.add(key);
    if (arrays && (before.items || after.items)) {
      walk(before.items ?? graph.any, after.items ?? graph.any, member(pointer, "0"),
        allowWidening && relation.widensArray, false);
    }
    if (objects) {
      const names = new Set([...before.properties.keys(), ...after.properties.keys(), ...before.required, ...after.required]);
      for (const name of [...names].sort()) {
        const path = member(pointer, name);
        const left = before.properties.get(name) ?? before.additional ?? graph.any;
        const right = after.properties.get(name) ?? after.additional ?? graph.any;
        if (before.required.has(name) && !after.required.has(name) && relation.widensObject) {
          add("property-optional", "breaking", path, "required", "optional");
        }
        if (!before.required.has(name) && after.required.has(name)) {
          add("property-required", "safe", path, "optional", "required");
        }
        const requiredForViability = losesViability && after.required.has(name);
        if (!before.properties.has(name) && after.properties.has(name) && left === graph.any) {
          add("property-added", "safe", path, "unconstrained", describe(right));
          if (!requiredForViability) continue;
        }
        if (relation.widensObject && left === graph.never && right !== graph.never && profiles.compare(left, right, path).wider) {
          add("property-allowed", "breaking", path, "forbidden", describe(right));
        } else if (left !== right && (after.properties.has(name) || after.additional ||
            !before.required.has(name) || after.required.has(name))) {
          walk(left, right, path, allowWidening && relation.widensObject, requiredForViability);
        }
      }
      if ((before.additional ?? graph.any) !== (after.additional ?? graph.any)) {
        const extra = profiles.compare(before.additional ?? graph.any, after.additional ?? graph.any, pointer);
        if (extra.wider ? relation.widensObject : extra.narrower) {
          add(extra.wider ? "constraint-widened" : "constraint-narrowed", extra.wider ? "breaking" : "safe",
            pointer, "additional properties: " + describe(before.additional ?? graph.any),
            "additional properties: " + describe(after.additional ?? graph.any));
        }
      }
    }
    active.delete(key);
  };
  const relation = profiles.compare(baseline, candidate, "");
  walk(baseline, candidate, "", true, true);
  if (relation.wider && !findings.some(f => f.severity === "breaking")) {
    findings.push(Object.freeze({ pointer: "", kind: "constraint-widened", severity: "breaking",
      baseline: describe(baseline), candidate: describe(candidate) }));
  } else if (relation.narrower && !findings.length) {
    findings.push(Object.freeze({ pointer: "", kind: "constraint-narrowed", severity: "safe",
      baseline: describe(baseline), candidate: describe(candidate) }));
  }
  return findings;
}

const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/**
 * Compare the outputs a producer can emit. Supply { payload }, { samples } or
 * { schema } independently for each side. Schemas use 2020-12 semantics for
 * local pointer references, types, scalar const/enum, object properties and
 * presence, additionalProperties, homogeneous items, and allOf/anyOf/oneOf.
 * Unknown assertions and deterministic analysis limits produce diagnostics.
 */
export function diffContracts(baseline: ContractInput, candidate: ContractInput): AnalysisReport {
  const graph = new Graph();
  const diagnostics: Diagnostic[] = [];
  const diagnose = (side: Diagnostic["side"], error: unknown) => {
    if (!(error instanceof Incomplete)) throw error;
    diagnostics.push(Object.freeze({ kind: "incomplete-analysis", side, pointer: error.pointer, message: error.message }));
  };
  const read = (input: unknown, side: "baseline" | "candidate") => {
    const explicit = record(input) && Object.hasOwn(input, "schema");
    const source: ContractSummary["source"] = explicit ? "schema" : "inferred";
    let node: Node | undefined;
    try {
      const budget = new Budget();
      if (!record(input)) throw new Incomplete("", "Expected a contract input");
      let raw: unknown;
      if (explicit) raw = input.schema;
      else if (Object.hasOwn(input, "samples") && Array.isArray(input.samples)) raw = infer(input.samples, budget);
      else if (Object.hasOwn(input, "payload")) raw = infer([input.payload], budget);
      else throw new Incomplete("", "Expected a payload, samples, or schema");
      node = graph.read(raw, budget);
    } catch (error) { diagnose(side, error); }
    return { node, summary: Object.freeze({ source, summary: node ? describe(node) : "unknown" }) };
  };
  const left = read(baseline, "baseline");
  const right = read(candidate, "candidate");
  let findings: Finding[] = [];
  if (left.node && right.node) {
    try { findings = compare(left.node, right.node, graph, new Budget()); }
    catch (error) { diagnose("comparison", error); }
  }
  findings.sort((a, b) => order(a.pointer, b.pointer) || order(a.kind, b.kind));
  return Object.freeze({
    reportVersion: 1, engineVersion: getEngineVersion(),
    verdict: diagnostics.length ? "incomplete" : findings.some(f => f.severity === "breaking") ? "breaking" : "safe",
    baseline: left.summary, candidate: right.summary,
    findings: Object.freeze(findings), diagnostics: Object.freeze(diagnostics),
  });
}
