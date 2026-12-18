import type { UnifiedAnalysisReport } from "@shapeproof/core";
import type { StudioState } from "./state.js";

export function formatJsonReport(report: UnifiedAnalysisReport, state: StudioState): string {
  return `${JSON.stringify({ format: "shapeproof-report-v1", report, inputs: state }, null, 2)}\n`;
}

export function formatMarkdownReport(report: UnifiedAnalysisReport, state: StudioState): string {
  const findings = report.findings.length
    ? report.findings.map(finding => `- **${finding.severity}** \`${finding.pointer || '"" (root)'}\`: ${finding.kind} (${finding.baseline} → ${finding.candidate})`).join("\n")
    : "- No semantic changes found.";
  const consumers = report.impact.consumers.map(consumer => {
    const fails = consumer.rules.some(rule => rule.candidate?.passed === false);
    return `- ${consumer.name}: ${fails ? "Fail" : "Pass"}`;
  }).join("\n") || "- No consumers configured.";
  const snippet = report.snippets
    ? `\n## Synthesized fixes\n\n### Zod guard\n\n\`\`\`ts\n${report.snippets.guard ?? "Unavailable for these inputs."}\n\`\`\`\n\n### Vitest regression test\n\n\`\`\`ts\n${report.snippets.regressionTest ?? "Unavailable for these inputs."}\n\`\`\`\n`
    : "";
  return `# ShapeProof Incident Report\n\n- **Verdict:** ${report.verdict}\n- **Engine:** ${report.engineVersion}\n- **Blast radius:** ${report.impact.blastRadius.status === "scored" ? `${report.impact.blastRadius.numerator}/${report.impact.blastRadius.denominator} consumers` : "Unscored"}\n\n## Findings\n\n${findings}\n\n## Consumer impact\n\n${consumers}\n${snippet}\n## Inputs\n\n### Baseline payload\n\n\`\`\`json\n${state.baseline.payload}\n\`\`\`\n\n### Candidate payload\n\n\`\`\`json\n${state.candidate.payload}\n\`\`\`\n`;
}
