import { describe, expect, it } from "vitest";
import { runAnalysis } from "../src/analysis.js";
import { formatJsonReport, formatMarkdownReport } from "../src/export.js";
import { loadPreset } from "../src/state.js";

describe("incident report formatters", () => {
  const state = loadPreset();
  const response = runAnalysis({ requestId: 1, state });

  it("formats a structured JSON report with inputs and findings", () => {
    expect(response.status).toBe("ready");
    if (response.status !== "ready") return;
    const json = formatJsonReport(response.report, state);
    expect(JSON.parse(json)).toMatchObject({ format: "shapeproof-report-v1", report: { verdict: "breaking" }, inputs: state });
  });

  it("formats a readable Markdown report with impact and synthesized fixes", () => {
    expect(response.status).toBe("ready");
    if (response.status !== "ready") return;
    const markdown = formatMarkdownReport(response.report, state);
    expect(markdown).toContain("# ShapeProof Incident Report");
    expect(markdown).toContain("## Findings");
    expect(markdown).toContain("## Consumer impact");
    expect(markdown).toContain("### Zod guard");
    expect(markdown).toContain("### Vitest regression test");
    expect(markdown).toContain(state.candidate.payload);
  });
});
