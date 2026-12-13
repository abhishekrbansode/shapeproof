import { describe, expect, it } from "vitest";
import { getEngineVersion } from "../src/index.js";

describe("getEngineVersion", () => {
  it("returns the package version", () => {
    expect(getEngineVersion()).toBe("0.1.0");
  });
});
