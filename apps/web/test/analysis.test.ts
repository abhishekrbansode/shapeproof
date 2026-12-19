import { incidentPresets } from "@shapeproof/core";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vitest";
import { isCurrentResponse, runAnalysis, type AnalysisRequest, type AnalysisResponse } from "../src/analysis.js";
import { restoreStudio } from "../src/share.js";
import { incidentSummaries, loadPreset, repairedPayload, togglePresetPayload } from "../src/state.js";
import { useAnalysis } from "../src/useAnalysis.js";

describe("Studio preset loading", () => {
  it("has a concise incident summary for every built-in preset", () => {
    expect(Object.keys(incidentSummaries).sort()).toEqual(incidentPresets.map(preset => preset.id).sort());
    for (const summary of Object.values(incidentSummaries)) expect(summary.length).toBeLessThan(125);
  });

  it.each(incidentPresets.filter(preset => repairedPayload(preset.id) !== null))("repairs all consumer rules for $id and can restore the incident payload", preset => {
    const broken = loadPreset(preset.id);
    const repaired = togglePresetPayload(broken, preset.id, false);
    if (!repaired) throw new Error(`Expected ${preset.id} to have a repaired payload.`);
    expect(repaired.candidate.payload).not.toBe(broken.candidate.payload);
    const response = runAnalysis({ requestId: 1, state: repaired });
    expect(response.status).toBe("ready");
    if (response.status === "ready") {
      expect(response.report.impact.consumers.flatMap(consumer => consumer.rules).every(rule => rule.candidate?.passed === true)).toBe(true);
    }
    expect(togglePresetPayload(repaired, preset.id, true)).toEqual(broken);
  });

  it("opens the payment webhook without a share fragment", () => {
    expect(restoreStudio("")).toEqual({ state: loadPreset(), presetId: "payment-webhook", warning: null });
  });

  it.each(incidentPresets)("loads $id from core with its fixture and optional schema", preset => {
    const state = loadPreset(preset.id);
    for (const side of ["baseline", "candidate"] as const) {
      const original = preset[side];
      expect(JSON.parse(state[side].payload)).toEqual("payload" in original ? original.payload : undefined);
      if ("schema" in original) expect(JSON.parse(state[side].schema)).toEqual(original.schema);
      else expect(state[side].schema).toBe("");
    }
    expect(JSON.parse(state.consumers)).toEqual(preset.consumers);
  });
});

describe("analysis worker protocol", () => {
  it("terminates an in-flight worker and ignores its late response after a newer request", () => {
    const workers: FakeWorker[] = [];
    class FakeWorker {
      onmessage?: (event: MessageEvent<AnalysisResponse>) => void;
      postMessage = vi.fn<(request: AnalysisRequest) => void>();
      terminate = vi.fn();
      constructor() { workers.push(this); }
      reply(index = 0) {
        const [request] = this.postMessage.mock.calls[index];
        this.onmessage?.(new MessageEvent("message", { data: runAnalysis(request) }));
      }
    }

    const initial = loadPreset();
    const newer = loadPreset("recursive-schema");
    let hook!: ReturnType<typeof useAnalysis>;
    function Probe() {
      hook = useAnalysis(initial);
      return null;
    }

    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    vi.stubGlobal("Worker", FakeWorker);
    let renderer: ReactTestRenderer | undefined;
    try {
      act(() => { renderer = create(createElement(Probe)); });
      act(() => { vi.runAllTimers(); });
      const [old] = workers;
      expect(old.postMessage).toHaveBeenCalledWith({ requestId: 1, state: initial });

      act(() => { hook.request(newer); });
      act(() => { vi.runAllTimers(); });
      expect(old.terminate).toHaveBeenCalledTimes(1);
      expect(workers).toHaveLength(2);
      expect(workers[1].postMessage).toHaveBeenCalledWith({ requestId: 2, state: newer });
      act(() => { old.reply(); });
      expect(hook.analysis).toEqual({ status: "pending" });
      act(() => { workers[1].reply(); });
      expect(hook.analysis).toMatchObject({ status: "ready", requestId: 2 });

      const ready = hook.analysis;
      act(() => { hook.request(initial); });
      expect(hook.analysis).toMatchObject({ status: "pending", report: ready.status === "ready" ? ready.report : undefined });
      act(() => { vi.runAllTimers(); });
      act(() => { workers[1].reply(); });
      expect(hook.analysis.status).toBe("pending");
      act(() => { workers[1].reply(1); });
      expect(hook.analysis).toMatchObject({ status: "ready", requestId: 3 });
    } finally {
      act(() => { renderer?.unmount(); });
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("returns the payment findings, radius and fixes under the same request ID", () => {
    const response = runAnalysis({ requestId: 6, state: loadPreset() });
    expect(response).toMatchObject({
      requestId: 6,
      status: "ready",
      report: {
        verdict: "breaking",
        findings: [{ pointer: "/data/amount" }, { pointer: "/data/currency" }],
        impact: { blastRadius: { numerator: 1, denominator: 1 } },
        snippets: { guard: expect.stringContaining("Number.isInteger"), regressionTest: expect.stringContaining("vitest") },
      },
    });
    expect(isCurrentResponse(response, 6)).toBe(true);
    expect(isCurrentResponse(response, 7)).toBe(false);
  });

  it("uses explicit schemas alongside fixtures for the recursive preset", () => {
    expect(runAnalysis({ requestId: 7, state: loadPreset("recursive-schema") })).toMatchObject({
      status: "ready",
      report: {
        verdict: "safe",
        findings: [{ kind: "union-narrowed" }],
        impact: { blastRadius: { numerator: 0, denominator: 1 } },
      },
    });
  });

  it("supports schema-only contracts and reports possible consumer violations", () => {
    const state = {
      baseline: { payload: "", schema: '{"type":"integer"}' },
      candidate: { payload: "", schema: '{"type":"string"}' },
      consumers: '[{"name":"reader","rules":[{"path":"$","predicate":"integer"}]}]',
    };
    expect(runAnalysis({ requestId: 8, state })).toMatchObject({
      status: "ready",
      report: { impact: { blastRadius: { status: "unscored" }, possibleViolations: [{ consumer: "reader" }] } },
    });
  });

  it.each([
    ["baseline", "payload", '{"amount":1e400}', "Baseline payload"],
    ["candidate", "payload", '{"amount":1e400}', "Candidate payload"],
    ["baseline", "schema", '{"type":"number","maximum":1e400}', "Baseline schema"],
    ["candidate", "schema", '{"type":"number","maximum":1e400}', "Candidate schema"],
  ] as const)("rejects a non-finite number in the %s %s", (side, editor, input, field) => {
    const state = loadPreset();
    const response = runAnalysis({
      requestId: 1, state: { ...state, [side]: { ...state[side], [editor]: input } },
    });
    expect(response).toMatchObject({ status: "error", error: { field } });
  });

  it.each([
    ["duplicate", ["Ledger", "Ledger"]],
    ["empty", [""]],
    ["whitespace-only", [" \t "]],
  ] as const)("rejects %s consumer names in the Consumer rules field", (_description, names) => {
    const rules = [{ path: "$", predicate: "integer" }];
    const consumers = JSON.stringify(names.map(name => ({ name, rules })));
    expect(runAnalysis({ requestId: 1, state: { ...loadPreset(), consumers } })).toMatchObject({
      status: "error", error: { field: "Consumer rules" },
    });
  });

  it("returns field errors for malformed JSON or rules and handles the next request", () => {
    const state = loadPreset();
    const invalidJson = { ...state, candidate: { ...state.candidate, payload: "{" } };
    const error = runAnalysis({ requestId: 9, state: invalidJson });
    expect(error).toMatchObject({
      requestId: 9, status: "error", error: { field: "Candidate payload", message: "Enter valid JSON." },
    });
    const invalidRules = { ...state, consumers: '[{"name":"ledger","rules":[null]}]' };
    expect(runAnalysis({ requestId: 10, state: invalidRules })).toMatchObject({
      status: "error", error: { field: "Consumer rules" },
    });
    expect(isCurrentResponse(error, 11)).toBe(false);
    expect(runAnalysis({ requestId: 11, state }).status).toBe("ready");
  });
});
