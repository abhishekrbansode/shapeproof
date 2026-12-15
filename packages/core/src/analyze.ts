import { evaluateConsumers, type ConsumerImpact } from "./consumers.js";
import { diffContracts } from "./diff.js";
import type { AnalysisReport, ContractInput } from "./report.js";
import type { Consumer, FixturePair } from "./rules.js";
import { synthesizeFix, type FixSnippets } from "./synthesize.js";

export interface AnalysisOptions {
  readonly consumers?: readonly Consumer[];
  /** Select by name. Defaults to the first configured consumer. */
  readonly selectedConsumer?: string;
  /** Explicit examples can accompany schemas or multi-sample contracts. */
  readonly fixtures?: FixturePair;
}

export interface UnifiedAnalysisReport extends AnalysisReport {
  readonly impact: ConsumerImpact;
  readonly snippets: FixSnippets | null;
}

export function analyzeContracts(
  baseline: ContractInput,
  candidate: ContractInput,
  options: AnalysisOptions = {},
): UnifiedAnalysisReport {
  const diff = diffContracts(baseline, candidate);
  const fixtures = options.fixtures ?? (
    "payload" in baseline && Object.hasOwn(baseline, "payload") &&
    "payload" in candidate && Object.hasOwn(candidate, "payload")
      ? { baseline: baseline.payload, candidate: candidate.payload }
      : undefined
  );
  const consumers = options.consumers ?? [];
  const selected = options.selectedConsumer === undefined
    ? consumers[0]
    : consumers.find(consumer => consumer.name === options.selectedConsumer);
  const schemaOption = "schema" in candidate && Object.hasOwn(candidate, "schema")
    ? { candidateSchema: candidate.schema }
    : {};
  return Object.freeze({
    ...diff,
    impact: evaluateConsumers(consumers, { fixtures, findings: diff.findings, ...schemaOption }),
    snippets: selected ? synthesizeFix(selected, fixtures) : null,
  });
}
