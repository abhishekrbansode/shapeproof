export { diffContracts, getEngineVersion } from "./diff.js";
export { decodePointer, encodePointer } from "./pointer.js";
export type { AnalysisReport, ContractInput, ContractSummary, Diagnostic, Finding, FindingKind } from "./report.js";
export { analyzeContracts } from "./analyze.js";
export type { AnalysisOptions, UnifiedAnalysisReport } from "./analyze.js";
export { evaluateConsumers } from "./consumers.js";
export type {
  BlastRadius, ConsumerEvaluationOptions, ConsumerImpact, ConsumerResult, PossibleViolation, RuleLocation, RuleResult,
} from "./consumers.js";
export { incidentPresets } from "./presets.js";
export type { IncidentPreset } from "./presets.js";
export type { Consumer, ConsumerRule, FixturePair, Observation, RuleOutcome } from "./rules.js";
export type { SchemaRiskReason } from "./schema-impact.js";
export { synthesizeFix } from "./synthesize.js";
export type { FixSnippets, SynthesisIssue } from "./synthesize.js";
