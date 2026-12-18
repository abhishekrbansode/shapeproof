import { lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { AnalysisOptions, Consumer, ContractInput } from "@shapeproof/core";
import type { Invocation } from "./arguments.js";

export const configName = "shapeproof.config.json";
type Side = "baseline" | "candidate";
const sides: readonly Side[] = ["baseline", "candidate"];

export interface Artifact {
  uri: string;
  endLine: number;
}

interface SideSources {
  contract?: Artifact;
  fixture?: Artifact;
}

export interface Sources {
  root?: string;
  config?: { artifact: Artifact; consumers: string[] };
  baseline: SideSources;
  candidate: SideSources;
}

export interface Bundle {
  bundleVersion: 1;
  baseline: ContractInput;
  candidate: ContractInput;
  options: AnalysisOptions;
  sources?: Sources;
}

export function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""), (_key, value: unknown) => {
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new Error("Number is outside the supported finite range");
      }
      return value;
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${label}: ${message}`, { cause: error });
  }
}

export function jsonText(value: unknown): string {
  // Keep negative zero intact in replay data and in observed JSON values.
  const { rawJSON } = JSON as typeof JSON & { rawJSON(text: string): unknown };
  return JSON.stringify(value, (_key, entry: unknown) => Object.is(entry, -0) ? rawJSON("-0") : entry, 2) + "\n";
}

export function readJson() {
  let stdinUsed = false;
  return (file: string, optional = false) => {
    if (file === "-" && stdinUsed) throw new Error("Stdin (-) can only supply one JSON input.");
    if (file === "-") stdinUsed = true;
    let text: string;
    try {
      const bytes = readFileSync(file === "-" ? 0 : file);
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (error) {
      if (optional && (error as NodeJS.ErrnoException).code === "ENOENT" &&
          !lstatSync(file, { throwIfNoEntry: false })) return undefined;
      throw error;
    }
    const label = file === "-" ? "stdin" : file;
    const value = parseJson(text, label);
    if (file === "-") return { value };
    const path = relative(process.cwd(), file);
    const uri = isAbsolute(path)
      ? pathToFileURL(file).href
      : path.split(sep).map(encodeURIComponent).join("/");
    const endLine = text.split(/\r\n?|\n/).length;
    return { value, artifact: { uri, endLine } };
  };
}

function object(value: unknown, label: string, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`Expected an object for ${label}.`);
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`Unknown field "${key}" in ${label}.`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Expected a nonempty string for ${label}.`);
  return value;
}

function consumer(value: unknown, label: string): Consumer {
  const { name, rules } = object(value, label, ["name", "rules"]);
  if (!Array.isArray(rules)) throw new Error(`Expected an array for ${label}.rules.`);
  return {
    name: string(name, `${label}.name`),
    rules: rules.map((entry: unknown, index) => {
      const ruleLabel = `${label}.rules[${index}]`;
      const { path, predicate, required } = object(entry, ruleLabel, ["path", "predicate", "required"]);
      if (typeof path !== "string" || typeof predicate !== "string") {
        throw new Error(`Expected string path and predicate fields in ${ruleLabel}.`);
      }
      if (required !== undefined && typeof required !== "boolean") {
        throw new Error(`Expected a boolean for ${ruleLabel}.required.`);
      }
      return required === undefined ? { path, predicate } : { path, predicate, required };
    }),
  };
}

function consumers(value: unknown): Consumer[] {
  if (!Array.isArray(value)) throw new Error("Expected an array for consumers.");
  return value.map((entry: unknown, index) => consumer(entry, `consumers[${index}]`));
}

function analysisOptions(rules: Consumer[], selection: unknown): AnalysisOptions {
  const names = new Set(rules.map(rule => rule.name));
  if (names.size !== rules.length) throw new Error("Consumer names must be unique.");
  if (selection === undefined) return { consumers: rules };
  const selectedConsumer = string(selection, "selectedConsumer");
  if (!names.has(selectedConsumer)) throw new Error(`Unknown selected consumer "${selectedConsumer}".`);
  return { consumers: rules, selectedConsumer };
}

function configPath(value: unknown, label: string, configFile: string): string | undefined {
  if (value === undefined) return undefined;
  const file = string(value, label);
  return file === "-" ? file : resolve(dirname(configFile), file);
}

function checkStdin(paths: (string | undefined)[]): void {
  if (paths.filter(path => path === "-").length > 1) throw new Error("Stdin (-) can only supply one JSON input.");
}

export function loadComparison(invocation: Invocation, read: ReturnType<typeof readJson>): Bundle {
  const { command, options, positionals } = invocation;
  const explicitConfig = options.get("config");
  const configFile = explicitConfig ?? configName;
  const schema = {
    baseline: options.get("baseline-schema"),
    candidate: options.get("candidate-schema"),
  };
  const payload = {
    baseline: options.get("baseline"),
    candidate: options.get("candidate"),
  };
  checkStdin([explicitConfig, ...positionals, ...Object.values(payload), ...Object.values(schema)]);
  const configInput = command === "check" ? read(configFile, explicitConfig === undefined) : undefined;
  const config = configInput ? object(configInput.value, configFile, [
    "baseline", "candidate", "baselineSchema", "candidateSchema", "consumers", "selectedConsumer",
  ]) : {};
  const configured = {
    baseline: configPath(config.baseline, "baseline", configFile),
    candidate: configPath(config.candidate, "candidate", configFile),
    baselineSchema: configPath(config.baselineSchema, "baselineSchema", configFile),
    candidateSchema: configPath(config.candidateSchema, "candidateSchema", configFile),
  };

  if (positionals.length > 2) throw new Error(`Expected at most two positional inputs for ${command}.`);
  if (positionals.length === 1) {
    const [file] = positionals;
    const open = sides.filter(side => !payload[side] && !schema[side]);
    const missing = open.filter(side => !configured[side] && !configured[`${side}Schema`]);
    const side = open.length === 1 ? open[0] : missing.length === 1 ? missing[0] : undefined;
    if (!side) throw new Error("Ambiguous input. Use --baseline and --candidate to specify payloads.");
    payload[side] = file;
  }
  if (positionals.length === 2) {
    if (payload.baseline || payload.candidate) {
      throw new Error("Use positional payloads or --baseline and --candidate flags.");
    }
    [payload.baseline, payload.candidate] = positionals;
  }

  for (const side of sides) {
    payload[side] ??= configured[side];
    schema[side] ??= configured[`${side}Schema`];
  }
  checkStdin([explicitConfig, ...Object.values(payload), ...Object.values(schema)]);

  const configuredConsumers = config.consumers === undefined ? [] : consumers(config.consumers);
  const rules = [...configuredConsumers];
  for (const entry of invocation.consumers) rules.push(consumer(parseJson(entry, "--consumer"), "--consumer"));
  const analysis = analysisOptions(rules, options.get("selected-consumer") ?? config.selectedConsumer);
  const sources: Sources = {
    root: pathToFileURL(resolve(process.cwd()) + sep).href,
    config: configInput?.artifact && { artifact: configInput.artifact, consumers: configuredConsumers.map(c => c.name) },
    baseline: {},
    candidate: {},
  };
  function loadSide(side: Side): ContractInput {
    const examplePath = payload[side];
    const schemaPath = schema[side];
    const example = examplePath === undefined ? undefined : read(examplePath);
    const explicit = schemaPath === undefined ? undefined : read(schemaPath);
    sources[side] = { contract: (explicit ?? example)?.artifact, fixture: example?.artifact };
    if (explicit) return example ? { schema: explicit.value, payload: example.value } : { schema: explicit.value };
    if (example) return { payload: example.value };
    throw new Error(`Missing ${side} input. Supply a payload or --${side}-schema.`);
  }
  return { bundleVersion: 1, baseline: loadSide("baseline"), candidate: loadSide("candidate"), options: analysis, sources };
}

function contract(value: unknown, label: string): ContractInput {
  const input = object(value, label, ["schema", "payload", "samples"]);
  if (Object.hasOwn(input, "samples")) {
    if (!Array.isArray(input.samples) || Object.keys(input).length !== 1) {
      throw new Error(`Expected samples alone as an array in ${label}.`);
    }
    return { samples: input.samples };
  }
  if (Object.hasOwn(input, "schema")) {
    return Object.hasOwn(input, "payload") ? { schema: input.schema, payload: input.payload } : { schema: input.schema };
  }
  if (Object.hasOwn(input, "payload")) return { payload: input.payload };
  throw new Error(`Expected payload, samples, or schema in ${label}.`);
}

function bundleSources(value: unknown): Sources {
  const data = object(value, "bundle.sources", ["root", "config", ...sides]);
  const root = data.root === undefined ? undefined : string(data.root, "bundle.sources.root");
  if (root !== undefined && !root.startsWith("file:///")) throw new Error("Expected a file URI for bundle.sources.root.");
  function artifact(value: unknown, key: string): Artifact {
    const { uri, endLine } = object(value, key, ["uri", "endLine"]);
    if (typeof endLine !== "number" || !Number.isSafeInteger(endLine) || endLine < 1) {
      throw new Error(`Expected a positive line count in ${key}.`);
    }
    return { uri: string(uri, `${key}.uri`), endLine };
  }
  function sideSource(side: Side): SideSources {
    const label = `bundle.sources.${side}`;
    const { contract, fixture } = object(data[side] ?? {}, label, ["contract", "fixture"]);
    return {
      contract: contract === undefined ? undefined : artifact(contract, label + ".contract"),
      fixture: fixture === undefined ? undefined : artifact(fixture, label + ".fixture"),
    };
  }
  let config: Sources["config"];
  if (data.config !== undefined) {
    const label = "bundle.sources.config";
    const source = object(data.config, label, ["artifact", "consumers"]);
    if (!Array.isArray(source.consumers)) throw new Error(`Expected an array for ${label}.consumers.`);
    config = {
      artifact: artifact(source.artifact, label + ".artifact"),
      consumers: source.consumers.map(name => string(name, label + ".consumers")),
    };
  }
  return { root, config, baseline: sideSource("baseline"), candidate: sideSource("candidate") };
}

export function loadBundle(value: unknown): Bundle {
  const data = object(value, "bundle", ["bundleVersion", "baseline", "candidate", "options", "sources"]);
  if (data.bundleVersion !== 1) throw new Error("Unsupported bundleVersion. Expected 1.");
  const options = object(data.options, "bundle.options", ["consumers", "selectedConsumer", "fixtures"]);
  const analysis = analysisOptions(options.consumers === undefined ? [] : consumers(options.consumers), options.selectedConsumer);
  let fixtures: AnalysisOptions["fixtures"];
  if (options.fixtures !== undefined) {
    const pair = object(options.fixtures, "bundle.options.fixtures", sides);
    if (!sides.every(side => Object.hasOwn(pair, side))) throw new Error("Bundle fixtures require both sides.");
    fixtures = { baseline: pair.baseline, candidate: pair.candidate };
  }
  return {
    bundleVersion: 1,
    baseline: contract(data.baseline, "bundle.baseline"),
    candidate: contract(data.candidate, "bundle.candidate"),
    options: fixtures ? { ...analysis, fixtures } : analysis,
    sources: data.sources === undefined ? undefined : bundleSources(data.sources),
  };
}

export function writeBundle(file: string, bundle: Bundle): void {
  const contents = jsonText(bundle);
  const directory = mkdtempSync(join(dirname(resolve(file)), ".shapeproof-"));
  try {
    const temporary = join(directory, "bundle.json");
    writeFileSync(temporary, contents);
    renameSync(temporary, file);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
