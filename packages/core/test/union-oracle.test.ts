import { expect, it } from "vitest";
import { diffContracts } from "../src/index.js";

it("agrees with a truth table for 256 seeded pairs of overlapping output unions", () => {
  // These four values cover every distinguishable scalar in this vocabulary.
  // All other JSON values fail every branch.
  const domain = [false, true, null, "leaf"];
  const atoms = [
    { schema: { type: "boolean" }, values: [false, true] },
    { schema: { const: false }, values: [false] },
    { schema: { const: true }, values: [true] },
    { schema: { enum: [null, false] }, values: [null, false] },
    { schema: { enum: ["leaf", true] }, values: ["leaf", true] },
  ];
  let seed = 0x51a9;
  const pick = (size: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * size);
  };
  const union = () => {
    const exact = pick(2) === 0;
    const branches = Array.from({ length: 1 + pick(4) }, () => atoms[pick(atoms.length)]);
    const matches = domain.map(v => branches.filter(b => (b.values as unknown[]).includes(v)).length);
    return {
      schema: { [exact ? "oneOf" : "anyOf"]: branches.map(b => b.schema) },
      accepts: matches.map(n => exact ? n === 1 : n >= 1),
      overlaps: matches.map(n => n > 1),
    };
  };
  for (let i = 0; i < 256; i++) {
    const before = union();
    const after = union();
    const widened = after.accepts.some((allowed, j) => allowed && !before.accepts[j]);
    const collapsed = !after.accepts.includes(true) && after.overlaps.some((v, j) => v && before.accepts[j]);
    const report = diffContracts({ schema: before.schema }, { schema: after.schema });
    expect(report.verdict, JSON.stringify([before.schema, after.schema])).toBe(widened || collapsed ? "breaking" : "safe");
  }
});
