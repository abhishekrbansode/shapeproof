/** A schema takes precedence over its example. Use samples for multiple observations. */
export type ContractInput =
  | { readonly schema: unknown; readonly payload?: unknown }
  | { readonly payload: unknown }
  | { readonly samples: readonly unknown[] };

export interface ContractSummary {
  readonly source: "schema" | "inferred";
  readonly summary: string;
}

export type FindingKind =
  | "type-changed" | "type-narrowed" | "null-allowed"
  | "property-optional" | "property-required" | "property-added" | "property-allowed"
  | "union-narrowed" | "union-widened" | "union-empty"
  | "constraint-narrowed" | "constraint-widened";

export interface Finding {
  readonly kind: FindingKind;
  readonly severity: "breaking" | "safe";
  /** Instance pointer. Index 0 represents the item contract of a homogeneous array. */
  readonly pointer: string;
  readonly baseline: string;
  readonly candidate: string;
}

export interface Diagnostic {
  readonly kind: "incomplete-analysis";
  readonly side: "baseline" | "candidate" | "comparison";
  /** Input pointer for normalization errors, instance pointer for comparison errors. */
  readonly pointer: string;
  readonly message: string;
}

export interface AnalysisReport {
  readonly reportVersion: 1;
  readonly engineVersion: string;
  readonly verdict: "breaking" | "safe" | "incomplete";
  readonly baseline: ContractSummary;
  readonly candidate: ContractSummary;
  readonly findings: readonly Finding[];
  readonly diagnostics: readonly Diagnostic[];
}
