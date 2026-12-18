import { defaultPresetId, isStudioState, loadPreset, matchingPresetId, type StudioState } from "./state.js";

export const maxShareBytes = 32_768;
const prefix = "#v1=";
const malformed = "This ShapeProof link is malformed or uses an unsupported version.";
const oversized = "This ShapeProof link exceeds the 32 KiB sharing limit.";

function toBase64Url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function encodeShare(state: StudioState): string {
  const bytes = new TextEncoder().encode(JSON.stringify(state));
  if (bytes.length > maxShareBytes) throw new Error(oversized);
  return prefix + toBase64Url(bytes);
}

export function decodeShare(hash: string): StudioState {
  if (!hash.startsWith(prefix)) throw new Error(malformed);
  const encoded = hash.slice(prefix.length);
  if (Math.floor(encoded.length * 3 / 4) > maxShareBytes) throw new Error(oversized);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) throw new Error(malformed);

  try {
    const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    if (toBase64Url(bytes) !== encoded) throw new Error(malformed);
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (isStudioState(value)) return value;
  } catch {
    throw new Error(malformed);
  }
  throw new Error(malformed);
}

export function restoreStudio(hash: string): {
  state: StudioState;
  presetId: string | null;
  warning: string | null;
} {
  if (hash) {
    try {
      const state = decodeShare(hash);
      return { state, presetId: matchingPresetId(state), warning: null };
    } catch (error) {
      return { state: loadPreset(), presetId: defaultPresetId, warning: (error as Error).message };
    }
  }
  return { state: loadPreset(), presetId: defaultPresetId, warning: null };
}
