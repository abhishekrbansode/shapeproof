import { analyzeContracts } from "@shapeproof/core";
import type { Consumer, ContractInput, UnifiedAnalysisReport } from "@shapeproof/core";
import { isRecord, type ContractEditor, type StudioState } from "./state.js";

export interface AnalysisRequest {
  readonly requestId: number;
  readonly state: StudioState;
}

type InputField = "Baseline payload" | "Baseline schema" | "Candidate payload" |
  "Candidate schema" | "Consumer rules" | "Analysis";

export type AnalysisResponse = { readonly requestId: number } & (
  | { readonly status: "ready"; readonly report: UnifiedAnalysisReport }
  | { readonly status: "error"; readonly error: { readonly field: InputField; readonly message: string } }
);

class InputError extends Error {
  constructor(readonly field: InputField, message: string) {
    super(message);
  }
}

function parseJson(text: string, field: InputField): unknown {
  try {
    return JSON.parse(text, (_key, value: unknown) => {
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new InputError(field, "Number is outside the supported finite range.");
      }
      return value;
    });
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(field, "Enter valid JSON.");
  }
}

function parseContract(editor: ContractEditor, side: "Baseline" | "Candidate"): ContractInput {
  const hasPayload = editor.payload.trim() !== "";
  const payload = hasPayload ? parseJson(editor.payload, `${side} payload`) : undefined;
  if (editor.schema.trim()) {
    const schema = parseJson(editor.schema, `${side} schema`);
    return hasPayload ? { schema, payload } : { schema };
  }
  if (hasPayload) return { payload };
  throw new InputError(`${side} payload`, "Enter a payload or a schema.");
}

function parseConsumers(text: string): readonly Consumer[] {
  const value = parseJson(text, "Consumer rules");
  if (!Array.isArray(value) || !value.every(consumer =>
    isRecord(consumer) && typeof consumer.name === "string" && consumer.name.trim() !== "" && Array.isArray(consumer.rules) &&
    consumer.rules.every(rule =>
      isRecord(rule) && typeof rule.path === "string" && typeof rule.predicate === "string" &&
      (!Object.hasOwn(rule, "required") || typeof rule.required === "boolean"),
    ),
  )) {
    throw new InputError("Consumer rules", "Enter an array of named consumers with path and predicate rules.");
  }
  const names = new Set(value.map((consumer: Consumer) => consumer.name));
  if (names.size !== value.length) throw new InputError("Consumer rules", "Consumer names must be unique.");
  return value;
}

export function runAnalysis({ requestId, state }: AnalysisRequest): AnalysisResponse {
  try {
    const baseline = parseContract(state.baseline, "Baseline");
    const candidate = parseContract(state.candidate, "Candidate");
    const consumers = parseConsumers(state.consumers);
    return { requestId, status: "ready", report: analyzeContracts(baseline, candidate, { consumers }) };
  } catch (error) {
    return {
      requestId,
      status: "error",
      error: error instanceof InputError
        ? { field: error.field, message: error.message }
        : { field: "Analysis", message: error instanceof Error ? error.message : "Analysis failed." },
    };
  }
}

export function isCurrentResponse(response: AnalysisResponse, latestRequestId: number): boolean {
  return response.requestId === latestRequestId;
}
