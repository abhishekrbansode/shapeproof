import type { RuleOutcome, RuleResult, UnifiedAnalysisReport } from "@shapeproof/core";
import type { Format } from "./arguments.js";
import { jsonText, type Artifact, type Sources } from "./inputs.js";

export function isRegression(rule: RuleResult): boolean {
  return rule.baseline?.passed === true && rule.candidate?.passed === false;
}

export function exitCode(report: UnifiedAnalysisReport): 0 | 1 | 2 {
  const rules = report.impact.consumers.flatMap(consumer => consumer.rules);
  if (report.verdict === "incomplete" || rules.some(rule => rule.issue !== null) ||
      report.impact.possibleViolations.some(violation => violation.reason === "candidate-schema-incomplete")) {
    return 2;
  }
  return report.verdict === "breaking" || rules.some(isRegression) ? 1 : 0;
}

function text(value: string): string {
  return [...value].map(character => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || code === 0x7f ? JSON.stringify(character).slice(1, -1) : character;
  }).join("")
    .replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[character] ?? character)
    .replace(/[\\`*_[\]{}|~#]/g, "\\$&");
}

function observation(result: RuleOutcome | null): string {
  if (!result) return "—";
  const value = result.status === "missing" ? "missing" : text(JSON.stringify(result.value));
  return `${result.passed ? "Pass" : "Fail"} (${value})`;
}

function codeBlock(source: string): string {
  const longest = (source.match(/`+/g) ?? []).reduce((length, run) => Math.max(length, run.length), 2);
  const fence = "`".repeat(longest + 1);
  return `${fence}ts\n${source.trimEnd()}\n${fence}`;
}

function markdown(report: UnifiedAnalysisReport, status: 0 | 1 | 2, gate: boolean): string {
  const lines = [
    "# ShapeProof report", "",
    `**Verdict:** ${report.verdict}`,
  ];
  if (gate) lines.push("", `**Release gate:** ${["passed", "failed", "incomplete"][status]}`);
  lines.push("", "## Findings", "");
  if (!report.findings.length) lines.push("No semantic findings.");
  else {
    lines.push("| Severity | Finding | JSON pointer | Baseline | Candidate |",
      "| --- | --- | --- | --- | --- |");
    for (const { severity, kind, pointer, baseline, candidate } of report.findings) {
      lines.push(`| ${severity} | ${kind} | ${text(pointer || "(root)")} | ${text(baseline)} | ${text(candidate)} |`);
    }
  }

  if (gate || report.impact.consumers.length) {
    const { blastRadius, consumers, possibleViolations, preExistingFailures } = report.impact;
    lines.push("", "## Consumer impact", "");
    lines.push(blastRadius.status === "unscored" ? "**Blast radius:** unscored"
      : `**Blast radius:** ${blastRadius.numerator}/${blastRadius.denominator} consumers (${Number(blastRadius.percentage.toFixed(2))}%)`);
    lines.push("", `**Pre-existing rule failures:** ${preExistingFailures.length}`);
    if (!consumers.length) lines.push("", "No consumers configured.");
    for (const consumer of consumers) {
      lines.push("", `### ${text(consumer.name)}`, "");
      if (!consumer.rules.length) {
        lines.push("No rules configured.");
        continue;
      }
      lines.push("| Path | Predicate | Presence | Baseline | Candidate | Impact |",
        "| --- | --- | --- | --- | --- | --- |");
      for (const rule of consumer.rules) {
        const impact = rule.issue ? "Incomplete" : isRegression(rule) ? "New failure"
          : rule.baseline?.passed === false ? "Pre-existing failure" : "—";
        lines.push(`| ${text(rule.rule.path)} | ${text(rule.rule.predicate)} | ${rule.rule.required === false ? "Optional" : "Required"} | ${observation(rule.baseline)} | ${observation(rule.candidate)} | ${impact} |`);
      }
    }
    const risks = possibleViolations.filter(risk => risk.reason === "candidate-may-violate");
    if (risks.length) {
      lines.push("", "### Schema risks", "");
      for (const risk of risks) {
        lines.push(`- ${text(risk.consumer)} · ${text(risk.path)} — Candidate may violate the rule`);
      }
    }
  }

  const diagnostics = report.diagnostics.map(({ side, pointer, message }) =>
    `${side} ${pointer || "(root)"} — ${message}`);
  for (const consumer of report.impact.consumers) {
    for (const rule of consumer.rules) {
      if (rule.issue) diagnostics.push(`${consumer.name} · ${rule.rule.path} — ${rule.issue}`);
    }
  }
  for (const risk of report.impact.possibleViolations) {
    if (risk.reason === "candidate-schema-incomplete") {
      diagnostics.push(`${risk.consumer} · ${risk.path} — Schema evaluation incomplete`);
    }
  }
  lines.push("", "## Diagnostics", "");
  if (!diagnostics.length) lines.push("None.");
  else lines.push(...diagnostics.map(message => "- " + text(message)));

  const snippets = report.snippets;
  if (snippets) {
    lines.push("", `## Synthesized fixes for ${text(snippets.consumer)}`);
    if (snippets.guard) lines.push("", "### Zod guard", "", codeBlock(snippets.guard));
    if (snippets.regressionTest) lines.push("", "### Vitest regression test", "", codeBlock(snippets.regressionTest));
    for (const issue of snippets.issues) {
      const affected = issue.snippet === "test" ? "Vitest regression test" : "Zod guard and Vitest regression test";
      lines.push("", `- ${affected} unavailable — ${text(issue.message)}`);
    }
  }
  return lines.join("\n") + "\n";
}

type Level = "error" | "warning" | "note";

function sarif(report: UnifiedAnalysisReport, sources?: Sources): string {
  const rules = new Map<string, { id: string; shortDescription: { text: string } }>();
  const results: Record<string, unknown>[] = [];
  function add(kind: string, description: string, level: Level, message: string,
               pointer: string | null, artifact?: Artifact) {
    const ruleId = "shapeproof/" + kind;
    rules.set(ruleId, { id: ruleId, shortDescription: { text: description } });
    const location = {
      ...(artifact ? {
        physicalLocation: {
          artifactLocation: {
            uri: artifact.uri,
            ...(sources?.root && !/^[a-z][a-z\d+.-]*:/i.test(artifact.uri) ? { uriBaseId: "SRCROOT" } : {}),
          },
          // Anchor the result to the document. The logical location carries
          // the JSON pointer supplied by core.
          region: { startLine: 1, endLine: artifact.endLine },
        },
      } : {}),
      ...(pointer !== null ? {
        logicalLocations: [{ fullyQualifiedName: pointer || "#" }],
        properties: { jsonPointer: pointer },
      } : {}),
    };
    results.push({
      ruleId, level, message: { text: message.replaceAll("{", "{{").replaceAll("}", "}}") },
      ...(pointer !== null || artifact ? { locations: [location] } : {}),
    });
  }

  for (const finding of report.findings) {
    add(finding.kind, finding.kind.replaceAll("-", " "), finding.severity === "breaking" ? "error" : "note",
      `${finding.kind} at ${finding.pointer || "(root)"}: ${finding.baseline} → ${finding.candidate}`,
      finding.pointer, sources?.candidate.contract);
  }
  for (const diagnostic of report.diagnostics) {
    const source = diagnostic.side === "baseline" ? sources?.baseline : sources?.candidate;
    add(diagnostic.kind, "Incomplete contract analysis", "error",
      `${diagnostic.side}: ${diagnostic.message}`, diagnostic.pointer, source?.contract);
  }
  for (const consumer of report.impact.consumers) {
    for (const rule of consumer.rules) {
      if (rule.issue) {
        add("consumer-rule-incomplete", "Incomplete consumer rule", "error",
          `${consumer.name}: ${rule.issue}`, rule.pointer,
          sources?.config?.consumers.includes(consumer.name) ? sources.config.artifact : undefined);
      } else if (isRegression(rule)) {
        add("consumer-regression", "Consumer rule newly fails", "error",
          `${consumer.name}: ${rule.rule.path} must satisfy ${rule.rule.predicate}`,
          rule.pointer, sources?.candidate.fixture);
      }
    }
  }
  for (const risk of report.impact.possibleViolations) {
    const incomplete = risk.reason === "candidate-schema-incomplete";
    const description = incomplete ? "Incomplete consumer schema analysis" : "Candidate may violate a consumer rule";
    add(risk.reason, description, incomplete ? "error" : "warning",
      `${risk.consumer}: ${description} at ${risk.path}`, risk.pointer, sources?.candidate.contract);
  }
  return jsonText({
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: { name: "ShapeProof", version: report.engineVersion, rules: [...rules.values()] } },
      ...(sources?.root ? { originalUriBaseIds: { SRCROOT: { uri: sources.root } } } : {}),
      properties: { verdict: report.verdict, reportVersion: report.reportVersion },
      results,
    }],
  });
}

export function renderReport(report: UnifiedAnalysisReport, format: Format, status: 0 | 1 | 2,
                             gate: boolean, sources?: Sources): string {
  switch (format) {
    case "json": return jsonText(report);
    case "sarif": return sarif(report, sources);
    case "markdown": return markdown(report, status, gate);
  }
}
