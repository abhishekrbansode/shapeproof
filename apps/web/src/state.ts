import { incidentPresets } from "@shapeproof/core";
import type { ContractInput, IncidentPreset } from "@shapeproof/core";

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
  return presetState(preset);
}

function presetState(preset: IncidentPreset): StudioState {
  return {
    baseline: contractEditor(preset.baseline),
    candidate: contractEditor(preset.candidate),
    consumers: JSON.stringify(preset.consumers, null, 2),
  };
}

export function matchingPresetId(state: StudioState): string | null {
  const match = incidentPresets.find(preset => {
    const { baseline, candidate, consumers } = presetState(preset);
    return state.baseline.payload === baseline.payload && state.baseline.schema === baseline.schema &&
      state.candidate.payload === candidate.payload && state.candidate.schema === candidate.schema &&
      state.consumers === consumers;
  });
  return match?.id ?? null;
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
  return isRecord(value) && Object.keys(value).every(key => key === "payload" || key === "schema") &&
    typeof value.payload === "string" && typeof value.schema === "string";
}

export function isStudioState(value: unknown): value is StudioState {
  return isRecord(value) && Object.keys(value).every(key => ["baseline", "candidate", "consumers"].includes(key)) &&
    isContractEditor(value.baseline) &&
    isContractEditor(value.candidate) && typeof value.consumers === "string";
}
