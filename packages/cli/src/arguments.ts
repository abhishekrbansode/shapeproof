export type Command = "diff" | "check" | "init" | "replay";
export type Format = "markdown" | "json" | "sarif";

const inputs = ["baseline", "candidate", "baseline-schema", "candidate-schema"];
const commandOptions: Record<Command, readonly string[]> = {
  diff: ["format", ...inputs],
  check: ["format", ...inputs, "config", "consumer", "selected-consumer", "write-bundle"],
  init: ["dir"],
  replay: ["format"],
};

export const help = `Usage: shapeproof <command> [options]

  diff [baseline] [candidate]       Compare two JSON contracts.
  check [baseline] [candidate]      Compare contracts and gate on consumer regressions.
  init [directory]                  Create a starter config and fixtures (default: cwd).
  replay <bundle>                   Run a saved version 1 bundle through the check gate.

Options:
  --baseline <file>, --candidate <file>                Read JSON payloads. Use - for stdin once.
  --baseline-schema <file>, --candidate-schema <file>  Use explicit JSON Schemas, with optional payloads.
  --format markdown|json|sarif                         Report format (default: markdown).
  --config <file>                                      Check config (default: shapeproof.config.json if present).
  --consumer '<json>'                                  Add a consumer object to check (repeatable).
  --selected-consumer <name>                            Choose the consumer to synthesize fixes for.
  --write-bundle <file>                                Save check inputs for replay.
  --dir <directory>                                    Set the init destination.
  -h, --help                                            Show this help.
  -v, --version                                         Show the CLI and engine versions.

Config keys: baseline, candidate, baselineSchema, candidateSchema (paths relative to
the config file); consumers (array of {name, rules: [{path, predicate, required?}]});
selectedConsumer (name). CLI input flags override the corresponding config paths.
`;

export interface Invocation {
  command: Command;
  format: Format;
  positionals: string[];
  options: Map<string, string>;
  consumers: string[];
}

export function parseArguments(args: readonly string[]): Invocation | "help" | "version" {
  const [name, ...rest] = args;
  if (!name || name === "--help" || name === "-h") return "help";
  if (name === "--version" || name === "-v") return "version";
  if (!Object.hasOwn(commandOptions, name)) throw new Error(`Unknown command "${name}". See --help.`);
  const command = name as Command;
  const positionals: string[] = [];
  const options = new Map<string, string>();
  const consumers: string[] = [];
  let endOfOptions = false;

  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index];
    if (endOfOptions || arg === "-" || !arg.startsWith("-")) {
      positionals.push(arg);
    } else if (arg === "--") {
      endOfOptions = true;
    } else if (arg === "--help" || arg === "-h") {
      return "help";
    } else {
      const separator = arg.indexOf("=");
      const flag = separator < 0 ? arg : arg.slice(0, separator);
      const key = flag.slice(2);
      if (!flag.startsWith("--") || !commandOptions[command].includes(key)) {
        throw new Error(`Unknown option "${flag}" for ${command}. See --help.`);
      }
      const value = separator < 0 ? rest[++index] : arg.slice(separator + 1);
      if (!value || (separator < 0 && value.startsWith("-") && value !== "-")) {
        throw new Error(`Expected a value for ${flag}.`);
      }
      if (key === "consumer") {
        consumers.push(value);
      } else {
        if (options.has(key)) throw new Error(`Option ${flag} may only be used once.`);
        options.set(key, value);
      }
    }
  }
  const format = options.get("format") ?? "markdown";
  if (format !== "markdown" && format !== "json" && format !== "sarif") {
    throw new Error(`Unknown format "${format}". Expected markdown, json, or sarif.`);
  }
  return { command, format, positionals, options, consumers };
}
