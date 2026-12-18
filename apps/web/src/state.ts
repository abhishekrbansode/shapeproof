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

export const incidentSummaries: Readonly<Record<string, string>> = {
  "payment-webhook": "A payment deploy changed cents to text and nulled currency, rejecting ledger events.",
  "auth-token": "An auth release nulled org_id, leaving tenant routing without an organization key.",
  "orders-pagination": "Pagination switched orders from an array to a cursor envelope, breaking index-based readers.",
  "recursive-schema": "A recursive tree schema safely narrowed output node kinds while terminating $ref cycles.",
};

const repairedCandidatePayloads: Readonly<Record<string, unknown>> = {
  "payment-webhook": { data: { amount: 1250, currency: "USD" } },
  "auth-token": { org_id: "acme" },
  "orders-pagination": { orders: [{ id: 7 }] },
};

export function repairedPayload(id: string): string | null {
  const payload = repairedCandidatePayloads[id];
  return payload === undefined ? null : JSON.stringify(payload, null, 2);
}

export function togglePresetPayload(state: StudioState, id: string, isRepaired: boolean): StudioState | null {
  if (isRepaired) return loadPreset(id);
  const payload = repairedPayload(id);
  return payload === null ? null : { ...state, candidate: { ...state.candidate, payload } };
}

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
