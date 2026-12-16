#!/usr/bin/env node
import { analyzeContracts, getEngineVersion } from "@shapeproof/core";
import { help, parseArguments } from "./arguments.js";
import { init } from "./init.js";
import { loadBundle, loadComparison, readJson, writeBundle } from "./inputs.js";
import { exitCode, renderReport } from "./render.js";

const cliVersion = "0.1.0";

function run(args: readonly string[]): number {
  const invocation = parseArguments(args);
  if (invocation === "help" || invocation === "version") {
    process.stdout.write(invocation === "help" ? help : `ShapeProof CLI v${cliVersion} (engine v${getEngineVersion()})\n`);
    return 0;
  }

  const { command, format, options, positionals } = invocation;
  if (command === "init") {
    if (positionals.length > 1 || (positionals.length && options.has("dir"))) {
      throw new Error("Expected at most one init directory.");
    }
    init(options.get("dir") ?? positionals[0] ?? process.cwd());
    return 0;
  }

  const read = readJson();
  if (command === "replay" && positionals.length !== 1) {
    throw new Error("Expected one replay bundle. See --help.");
  }
  const bundle = command === "replay"
    ? loadBundle(read(positionals[0])?.value)
    : loadComparison(invocation, read);
  const report = analyzeContracts(bundle.baseline, bundle.candidate, bundle.options);
  const status = exitCode(report);
  const output = renderReport(report, format, status, command !== "diff", bundle.sources);
  const destination = options.get("write-bundle");
  if (destination !== undefined) writeBundle(destination, bundle);
  process.stdout.write(output);
  return status;
}

function reportError(error: unknown): void {
  process.exitCode = 2;
  process.stderr.write(`shapeproof: ${error instanceof Error ? error.message : String(error)}\n`);
}

process.stdout.on("error", reportError);
process.stderr.on("error", () => { process.exitCode = 2; });
try {
  process.exitCode = run(process.argv.slice(2));
} catch (error) {
  reportError(error);
}
