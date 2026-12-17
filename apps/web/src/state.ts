import { incidentPresets } from "@shapeproof/core";
import type { ContractInput } from "@shapeproof/core";

export interface ContractEditor {
  readonly payload: string;
  readonly schema: string;
}

export interface StudioState {
  readonly baseline: ContractEditor;
  readonly candidate: ContractEditor;
  readonly consumers: string;
}

export const defaultPresetId = "payment-webhook";

export function loadPreset(id: string = defaultPresetId): StudioState {
  const preset = incidentPresets.find(item => item.id === id);
  if (!preset) throw new Error(`Unknown incident preset "${id}".`);
  return {
    baseline: contractEditor(preset.baseline),
    candidate: contractEditor(preset.candidate),
    consumers: JSON.stringify(preset.consumers, null, 2),
  };
}

function contractEditor(input: ContractInput): ContractEditor {
  return {
    payload: "payload" in input ? JSON.stringify(input.payload, null, 2) : "",
    schema: "schema" in input ? JSON.stringify(input.schema, null, 2) : "",
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isContractEditor(value: unknown): value is ContractEditor {
  return isRecord(value) && typeof value.payload === "string" && typeof value.schema === "string";
}

export function isStudioState(value: unknown): value is StudioState {
  return isRecord(value) && isContractEditor(value.baseline) &&
    isContractEditor(value.candidate) && typeof value.consumers === "string";
}
