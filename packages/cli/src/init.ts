import { closeSync, lstatSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { configName, jsonText } from "./inputs.js";

const baseline = "baseline.json";
const candidate = "candidate.json";
const starter = {
  [configName]: {
    baseline,
    candidate,
    consumers: [{ name: "Ledger", rules: [{ path: "$.data.amount", predicate: "integer > 0" }] }],
  },
  [baseline]: { data: { amount: 1250 } },
  [candidate]: { data: { amount: 1500 } },
};

export function init(directory: string): void {
  mkdirSync(directory, { recursive: true });
  const files = Object.entries(starter).map(([name, value]) => [resolve(directory, name), value] as const);
  for (const [file] of files) {
    if (lstatSync(file, { throwIfNoEntry: false })) {
      throw new Error(`Refusing to overwrite existing destination "${file}".`);
    }
  }

  const created: string[] = [];
  try {
    for (const [file, value] of files) {
      // Exclusive creation also protects a destination created after preflight.
      const fd = openSync(file, "wx");
      created.push(file);
      try {
        writeFileSync(fd, jsonText(value));
      } finally {
        closeSync(fd);
      }
    }
  } catch (error) {
    for (const file of created) unlinkSync(file);
    throw error;
  }
}
