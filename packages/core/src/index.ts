/** Version of the ShapeProof analysis engine. */
export const getEngineVersion = (): string => "0.1.0";

/** Placeholder for a versioned analysis report. */
export interface AnalysisReport {
  readonly engineVersion: string;
}

/** Placeholder for a contract input. */
export interface ContractInput {
  readonly payload: unknown;
}
