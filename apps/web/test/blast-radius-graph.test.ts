import { analyzeContracts } from "@shapeproof/core";
import { createElement } from "react";
import { act, create } from "react-test-renderer";
import { describe, expect, it } from "vitest";
import { runAnalysis } from "../src/analysis.js";
import { BlastRadiusGraph, deriveBlastRadiusGraph } from "../src/BlastRadiusGraph.js";
import { Report } from "../src/Report.js";
import { loadPreset, togglePresetPayload } from "../src/state.js";

function paymentReport(repaired = false) {
  const preset = loadPreset("payment-webhook");
  const state = repaired ? togglePresetPayload(preset, "payment-webhook", false) : preset;
  if (!state) throw new Error("Expected a repaired preset.");
  const analysis = runAnalysis({ requestId: 1, state });
  if (analysis.status !== "ready") throw new Error(analysis.error.message);
  return analysis.report;
}

describe("contract blast-radius graph", () => {
  it("derives the breaking paths and their ledger rule edges from preset 1", () => {
    const graph = deriveBlastRadiusGraph(paymentReport());
    expect(graph.candidate).toMatchObject({ tone: "breaking", status: "Breaking" });
    expect(graph.percentage).toBe(100);
    expect(graph.findingNodes).toMatchObject([
      { id: "finding:/data/amount", tone: "breaking", details: ['$.data.amount · integer > 0 · 1250 → "1250"'] },
      { id: "finding:/data/currency", tone: "breaking", details: ['$.data.currency · string · "USD" → null'] },
    ]);
    expect(graph.consumerNodes).toMatchObject([
      { id: "consumer:ledger", tone: "breaking", failedRuleCount: 2, status: "2 failed rules" },
    ]);
    expect(graph.edges).toEqual([
      { from: "candidate", to: "finding:/data/amount", tone: "breaking" },
      { from: "candidate", to: "finding:/data/currency", tone: "breaking" },
      { from: "finding:/data/amount", to: "consumer:ledger", tone: "breaking" },
      { from: "finding:/data/currency", to: "consumer:ledger", tone: "breaking" },
    ]);
  });

  it("connects the repaired preset through an unchanged node with green edges and zero radius", () => {
    const graph = deriveBlastRadiusGraph(paymentReport(true));
    expect(graph.candidate).toMatchObject({ tone: "safe", status: "Compatible" });
    expect(graph.percentage).toBe(0);
    expect(graph.findingNodes).toMatchObject([{ id: "unchanged", label: "No semantic changes", pointers: [], tone: "safe" }]);
    expect(graph.consumerNodes).toMatchObject([{ id: "consumer:ledger", tone: "safe", failedRuleCount: 0, status: "Passing" }]);
    expect(graph.edges).toEqual([
      { from: "candidate", to: "unchanged", tone: "safe" },
      { from: "unchanged", to: "consumer:ledger", tone: "safe" },
    ]);
  });

  it("handles empty findings without consumers and preserves an unscored radius", () => {
    const graph = deriveBlastRadiusGraph(analyzeContracts({ payload: {} }, { payload: {} }));
    expect(graph.percentage).toBeNull();
    expect(graph.findingNodes).toMatchObject([{ id: "unchanged", tone: "safe" }]);
    expect(graph.consumerNodes).toEqual([]);
    expect(graph.edges).toEqual([{ from: "candidate", to: "unchanged", tone: "safe" }]);
  });

  it("preserves regression and pre-existing failure tones when fixture values change without semantic drift", () => {
    const report = analyzeContracts({ payload: { amount: 5 } }, { payload: { amount: 1 } }, {
      consumers: [
        { name: "new failure", rules: [{ path: "$.amount", predicate: "integer > 2" }] },
        { name: "existing failure", rules: [{ path: "$.amount", predicate: "integer > 10" }] },
        { name: "passing", rules: [{ path: "$.amount", predicate: "integer" }] },
      ],
    });
    const graph = deriveBlastRadiusGraph(report);
    expect(report.findings).toEqual([]);
    expect(graph.percentage).toBe(33);
    expect(graph.consumerNodes.map(node => node.tone)).toEqual(["breaking", "warning", "safe"]);
    expect(graph.edges.slice(1).map(edge => edge.tone)).toEqual(["breaking", "warning", "safe"]);
  });

  it("keeps hidden finding connections in the overflow node and marks schema risks amber", () => {
    const keys = ["a", "b", "c", "d", "e", "f", "g"];
    const baseline = Object.fromEntries(keys.map(key => [key, { type: "integer" }]));
    const candidate = Object.fromEntries(keys.map(key => [key, { type: "string" }]));
    const report = analyzeContracts(
      { schema: { type: "object", properties: baseline, required: keys } },
      { schema: { type: "object", properties: candidate, required: keys } },
      { consumers: [{ name: "reader", rules: [{ path: "$.g", predicate: "integer" }] }] },
    );
    const graph = deriveBlastRadiusGraph(report);
    expect(graph.findingNodes).toHaveLength(6);
    expect(graph.findingNodes[5]).toMatchObject({ id: "more", label: "+2 more", pointers: ["/f", "/g"] });
    expect(graph.consumerNodes[0]).toMatchObject({ tone: "warning", status: "Schema risk" });
    expect(graph.edges).toContainEqual({ from: "more", to: "consumer:reader", tone: "warning" });
    expect(graph.percentage).toBeNull();
  });

  it("does not attribute an unrelated fixture regression to a safe changed path", () => {
    const report = analyzeContracts({ payload: { amount: 5 } }, { payload: { amount: 1, currency: "USD" } }, {
      consumers: [{ name: "ledger", rules: [
        { path: "$.currency", predicate: "string", required: false },
        { path: "$.amount", predicate: "integer > 2" },
      ] }],
    });
    const graph = deriveBlastRadiusGraph(report);
    expect(graph.findingNodes).toMatchObject([
      { id: "finding:/currency", tone: "safe" },
      { id: "unchanged", label: "No linked changes" },
    ]);
    expect(graph.edges).toContainEqual({ from: "finding:/currency", to: "consumer:ledger", tone: "safe" });
    expect(graph.edges).toContainEqual({ from: "unchanged", to: "consumer:ledger", tone: "breaking" });
  });

  it("highlights connected edges, supports keyboard selection, and retains the graph during repair", () => {
    const broken = paymentReport();
    const renderer = create(createElement(Report, { report: broken }));
    try {
      const graph = renderer.root.findByType(BlastRadiusGraph);
      const amount = graph.findByProps({ "aria-label": "/data/amount, Breaking" });
      act(() => amount.props.onClick());
      expect(amount.props["aria-pressed"]).toBe(true);
      expect(graph.findAllByType("path").filter(path => path.props.className.includes("graph-edge-active"))).toHaveLength(2);
      expect(graph.findByProps({ "aria-label": "Selected graph node details" }).children).toEqual(['$.data.amount · integer > 0 · 1250 → "1250"']);

      const ledger = graph.findByProps({ "aria-label": "ledger, 2 failed rules" });
      act(() => ledger.props.onKeyDown({ key: "Enter", preventDefault() {} }));
      expect(ledger.props["aria-pressed"]).toBe(true);
      expect(graph.findAllByType("path").every(path => path.props.className.includes("graph-edge-active"))).toBe(true);
      const firstEdge = graph.findAllByType("path")[0];
      act(() => renderer.update(createElement(Report, { report: broken, pending: true })));
      expect(renderer.root.findByType(BlastRadiusGraph)).toBe(graph);
      act(() => renderer.update(createElement(Report, { report: paymentReport(true) })));
      expect(graph.findAllByType("path")[0]).toBe(firstEdge);
      expect(graph.findAllByType("path").every(path => path.props.className.includes("graph-safe"))).toBe(true);
      expect(graph.findByProps({ "aria-live": "polite" }).children).toEqual(["0% blast radius"]);
      expect(ledger.props["aria-pressed"]).toBe(true);
      expect(graph.findByProps({ "aria-label": "Selected graph node details" }).children.join("")).toContain("1250 → 1250");
    } finally {
      act(() => renderer.unmount());
    }
  });
});
