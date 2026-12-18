import { decodePointer, encodePointer } from "./pointer.js";
import type { Finding } from "./report.js";
import { compileRule, evaluateRule, type Consumer, type ConsumerRule, type FixturePair, type RuleOutcome } from "./rules.js";
import { schemaRiskEvaluator, type SchemaRiskReason } from "./schema-impact.js";

export interface ConsumerEvaluationOptions {
  readonly fixtures?: FixturePair;
  /** The candidate schema can supply possible violations when fixtures are absent. */
  readonly candidateSchema?: unknown;
  readonly findings?: readonly Finding[];
}

export interface RuleResult {
  readonly rule: ConsumerRule;
  readonly pointer: string | null;
  readonly findingPointers: readonly string[];
  readonly baseline: RuleOutcome | null;
  readonly candidate: RuleOutcome | null;
  readonly issue: string | null;
}

export interface ConsumerResult {
  readonly name: string;
  readonly rules: readonly RuleResult[];
}

export interface RuleLocation {
  readonly consumer: string;
  readonly ruleIndex: number;
  readonly path: string;
}

export interface PossibleViolation extends RuleLocation {
  readonly pointer: string;
  readonly findingPointers: readonly string[];
  readonly reason: SchemaRiskReason;
}

export type BlastRadius =
  | { readonly status: "unscored" }
  | { readonly status: "scored"; readonly numerator: number; readonly denominator: number; readonly percentage: number };

export interface ConsumerImpact {
  readonly consumers: readonly ConsumerResult[];
  readonly blastRadius: BlastRadius;
  readonly preExistingFailures: readonly RuleLocation[];
  /** Conservative schema risks. Only paired fixtures contribute to blast radius. */
  readonly possibleViolations: readonly PossibleViolation[];
}

export function evaluateConsumers(
  consumers: readonly Consumer[],
  options: ConsumerEvaluationOptions = {},
): ConsumerImpact {
  const { fixtures, findings = [] } = options;
  const riskFor = !fixtures && consumers.length && Object.hasOwn(options, "candidateSchema")
    ? schemaRiskEvaluator(options.candidateSchema)
    : undefined;
  const findingPaths = [...new Set(findings.map(finding => finding.pointer))]
    .map(pointer => ({ pointer, keys: decodePointer(pointer) }));
  const preExistingFailures: RuleLocation[] = [];
  const possibleViolations: PossibleViolation[] = [];
  const snapshots = new WeakMap<object, unknown>();
  let numerator = 0;

  const results = consumers.map(consumer => {
    let regressed = false;
    const rules = consumer.rules.map((inputRule, ruleIndex): RuleResult => {
      const rule = Object.freeze({ ...inputRule });
      const compiled = compileRule(rule);
      if (typeof compiled === "string") {
        return Object.freeze({
          rule, pointer: null, findingPointers: Object.freeze([]),
          baseline: null, candidate: null, issue: compiled,
        });
      }
      const pointer = encodePointer(compiled.tokens.map(token => token.key));
      // The diff engine uses index zero for homogeneous item contracts.
      const findingPointers = Object.freeze(findingPaths.filter(({ keys }) =>
        keys.length <= compiled.tokens.length && keys.every((key, i) => {
          const token = compiled.tokens[i];
          return key === token.key || (token.kind === "index" && key === "0");
        }),
      ).map(finding => finding.pointer));
      const location = { consumer: consumer.name, ruleIndex, path: rule.path };
      const baseline = fixtures ? evaluateRule(fixtures.baseline, compiled, snapshots) : null;
      const candidate = fixtures ? evaluateRule(fixtures.candidate, compiled, snapshots) : null;
      if (baseline?.passed === false) preExistingFailures.push(Object.freeze(location));
      if (baseline?.passed === true && candidate?.passed === false) regressed = true;
      const reason = riskFor?.(compiled);
      if (reason) possibleViolations.push(Object.freeze({ ...location, pointer, findingPointers, reason }));
      return Object.freeze({ rule, pointer, findingPointers, baseline, candidate, issue: null });
    });
    if (regressed) numerator++;
    return Object.freeze({ name: consumer.name, rules: Object.freeze(rules) });
  });

  const denominator = consumers.length;
  const blastRadius: BlastRadius = fixtures && denominator
    ? Object.freeze({ status: "scored", numerator, denominator, percentage: numerator / denominator * 100 })
    : Object.freeze({ status: "unscored" });
  return Object.freeze({
    consumers: Object.freeze(results),
    blastRadius,
    preExistingFailures: Object.freeze(preExistingFailures),
    possibleViolations: Object.freeze(possibleViolations),
  });
}
