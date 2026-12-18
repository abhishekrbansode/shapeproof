import { describe, expect, it } from "vitest";
import { decodeShare, encodeShare, maxShareBytes, restoreStudio } from "../src/share.js";
import { loadPreset } from "../src/state.js";

describe("Studio sharing", () => {
  it("round-trips both contracts, schemas and rules in a versioned Base64URL fragment", () => {
    const state = loadPreset("recursive-schema");
    const fragment = encodeShare(state);
    expect(fragment).toMatch(/^#v1=[A-Za-z0-9_-]+$/);
    expect(decodeShare(fragment)).toEqual(state);
  });

  it("rejects or strips unknown top-level fields in a share fragment", () => {
    const state = loadPreset();
    const hash = "#v1=" + Buffer.from(JSON.stringify({ ...state, hidden: "extra data" })).toString("base64url");
    let decoded;
    try {
      decoded = decodeShare(hash);
    } catch {
      return; // Rejecting the fragment also keeps the hidden field out of Studio.
    }
    expect(decoded).toStrictEqual(state);
  });

  it("recovers the recursive preset ID from its share fragment", () => {
    const state = loadPreset("recursive-schema");
    expect(restoreStudio(encodeShare(state))).toEqual({ state, presetId: "recursive-schema", warning: null });
  });

  it("preserves Unicode and editor formatting", () => {
    const state = { ...loadPreset(), consumers: '  [{"name":"Amount → 金額 💳","rules":[]}]\n' };
    expect(decodeShare(encodeShare(state))).toEqual(state);
  });

  it.each(["#v2=abcd", "#v1=?", "#v1=A", "#v1=Zh", "#v1=_w", "#v1=Zg", "#v1=e30"])(
    "rejects an invalid fragment (%s) and restores the default preset with a warning",
    hash => {
      expect(() => decodeShare(hash)).toThrow(/malformed/);
      expect(restoreStudio(hash)).toEqual({
        state: loadPreset(), presetId: "payment-webhook", warning: expect.stringMatching(/malformed/),
      });
    },
  );

  it("enforces the decoded UTF-8 byte limit on both encode and decode", () => {
    const state = { ...loadPreset(), consumers: "" };
    const serializedSize = new TextEncoder().encode(JSON.stringify(state)).length;
    const atLimit = { ...state, consumers: "a".repeat(maxShareBytes - serializedSize) };
    expect(decodeShare(encodeShare(atLimit))).toEqual(atLimit);

    const oversized = { ...atLimit, consumers: atLimit.consumers.slice(1) + "→" };
    const hash = "#v1=" + Buffer.from(JSON.stringify(oversized)).toString("base64url");
    expect(() => encodeShare(oversized)).toThrow(/32 KiB/);
    expect(() => decodeShare(hash)).toThrow(/32 KiB/);
    expect(restoreStudio(hash)).toMatchObject({
      state: loadPreset(), presetId: "payment-webhook", warning: expect.stringMatching(/32 KiB/),
    });
  });
});
