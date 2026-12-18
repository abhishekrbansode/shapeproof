import { member } from "./pointer.js";
import { Budget, Incomplete, jsonType, type JsonType } from "./schema.js";

/** Pool observations at each path, retaining separate object and array alternatives. */
export function infer(samples: readonly unknown[], budget: Budget, path = "", depth = 0): unknown {
  budget.enter(path, depth);
  if (!samples.length) throw new Incomplete(path, "No observations at this path");
  const groups = new Map<JsonType, unknown[]>();
  for (const value of samples) {
    budget.spend(path);
    const type = jsonType(value);
    if (!type) throw new Incomplete(path, "Expected a JSON value");
    const group = groups.get(type);
    if (group) group.push(value);
    else groups.set(type, [value]);
  }
  if (groups.has("number")) groups.delete("integer");
  const branches: unknown[] = [];
  for (const type of [...groups.keys()].sort()) {
    const values = groups.get(type);
    if (!values) throw new Incomplete(path, `Missing observations for ${type}`);
    if (type === "array") {
      const items: unknown[] = [];
      for (const array of values as unknown[][]) {
        for (const item of array) {
          budget.spend(path);
          items.push(item);
        }
      }
      branches.push({ type, items: infer(items, budget, member(path, "0"), depth + 1) });
    } else if (type === "object") {
      const members = new Map<string, unknown[]>();
      for (const object of values as Record<string, unknown>[]) {
        for (const key of Object.keys(object)) {
          budget.spend(path);
          const observations = members.get(key);
          if (observations) observations.push(object[key]);
          else members.set(key, [object[key]]);
        }
      }
      const properties: Record<string, unknown> = Object.create(null);
      const required: string[] = [];
      for (const key of [...members.keys()].sort()) {
        const observations = members.get(key);
        if (!observations) throw new Incomplete(path, `Missing observations for ${key}`);
        properties[key] = infer(observations, budget, member(path, key), depth + 1);
        if (observations.length === values.length) required.push(key);
      }
      branches.push({ type, properties, required });
    } else {
      branches.push({ type });
    }
  }
  return branches.length === 1 ? branches[0] : { anyOf: branches };
}
