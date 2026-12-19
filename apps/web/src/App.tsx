import { incidentPresets } from "@shapeproof/core";
import { useEffect, useState } from "react";
import { CopyButton, Report } from "./Report.js";
import { encodeShare, restoreStudio } from "./share.js";
import { incidentSummaries, loadPreset, repairedPayload, togglePresetPayload, type StudioState } from "./state.js";
import { useAnalysis } from "./useAnalysis.js";
import { formatJsonReport, formatMarkdownReport } from "./export.js";

export function App() {
  const [studio, setStudio] = useState(() => restoreStudio(window.location.hash));
  const [isRepaired, setIsRepaired] = useState(false);
  const { state, presetId, warning } = studio;
  const { analysis, request } = useAnalysis(state);

  useEffect(() => {
    const restore = () => {
      const next = restoreStudio(window.location.hash);
      setIsRepaired(false);
      setStudio(next);
      request(next.state);
    };
    window.addEventListener("hashchange", restore);
    return () => window.removeEventListener("hashchange", restore);
  }, [request]);

  function edit(next: StudioState) {
    setIsRepaired(false);
    setStudio({ ...studio, state: next, presetId: null });
    request(next, 160);
  }

  function selectPreset(id: string) {
    setIsRepaired(false);
    const next = loadPreset(id);
    setStudio({ state: next, presetId: id, warning: null });
    request(next);
  }

  function shareLink() {
    const url = new URL(window.location.href);
    url.hash = encodeShare(state);
    window.history.pushState(null, "", url);
    return url.href;
  }

  function toggleRepair() {
    if (!presetId) return;
    const next = togglePresetPayload(state, presetId, isRepaired);
    if (!next) return;
    setStudio({ ...studio, state: next });
    setIsRepaired(!isRepaired);
    request(next);
  }

  function download(name: string, type: string, content: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const canToggleRepair = presetId !== null && repairedPayload(presetId) !== null;
  const report = analysis.status === "error" ? undefined : analysis.report;

  return (
    <>
      <header className="topbar">
        <div className="shell topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            <div><h1>ShapeProof <span>Studio</span></h1><p className="brand-subtitle">Catch silent API &amp; webhook contract breaks before they reach production consumers.</p></div>
          </div>
          <CopyButton label="Share Link" getText={shareLink} className="share-button" />
        </div>
      </header>

      <main className="shell studio">
        {warning && (
          <div className="warning">
            <p role="alert">{warning} Loaded the payment webhook preset.</p>
            <button type="button" onClick={() => setStudio({ ...studio, warning: null })}>Dismiss</button>
          </div>
        )}

        <section aria-labelledby="presets-title">
          <div className="section-heading">
            <h2 id="presets-title">Incident presets</h2>
            <p>Compare API and webhook contracts before they reach consumers.</p>
          </div>
          <div className="presets">
            {incidentPresets.map(preset => (
              <button
                key={preset.id}
                type="button"
                className="preset"
                aria-pressed={presetId === preset.id}
                onClick={() => selectPreset(preset.id)}
              >
                <span>{preset.title}</span>
                <small>{incidentSummaries[preset.id]}</small>
              </button>
            ))}
          </div>
          <button type="button" className="results-link" aria-controls="results-title" onClick={() => {
            const heading = document.getElementById("results-title");
            heading?.focus();
            heading?.scrollIntoView();
          }}>View analysis ↓</button>
        </section>

        <div className="workspace">
          <section className="inputs" aria-labelledby="inputs-title">
            <div className="section-heading">
              <h2 id="inputs-title">Contract inputs</h2>
              <p>Edits run automatically.</p>
            </div>
            {(["baseline", "candidate"] as const).map(side => (
              <section key={side} className="panel editor" aria-labelledby={`${side}-title`}>
                <h3 id={`${side}-title`}>{side === "baseline" ? "Baseline" : "Candidate"}</h3>
                <label htmlFor={`${side}-payload`}>Payload</label>
                <textarea
                  id={`${side}-payload`}
                  rows={7}
                  value={state[side].payload}
                  onChange={event => edit({ ...state, [side]: { ...state[side], payload: event.target.value } })}
                  spellCheck={false}
                />
                <label htmlFor={`${side}-schema`}>Schema <span>optional</span></label>
                <textarea
                  id={`${side}-schema`}
                  rows={state[side].schema ? 8 : 2}
                  value={state[side].schema}
                  onChange={event => edit({ ...state, [side]: { ...state[side], schema: event.target.value } })}
                  placeholder="JSON Schema"
                  spellCheck={false}
                />
              </section>
            ))}
            {canToggleRepair && <button className="repair-toggle" type="button" aria-pressed={isRepaired} onClick={toggleRepair}>{isRepaired ? "Restore Incident" : "Test Repaired Payload"}</button>}
            <section className="panel editor">
              <h3><label htmlFor="consumers">Consumer Rules</label></h3>
              <textarea
                id="consumers"
                rows={10}
                value={state.consumers}
                onChange={event => edit({ ...state, consumers: event.target.value })}
                spellCheck={false}
              />
            </section>
          </section>

          <section className="results" aria-labelledby="results-title" aria-busy={analysis.status === "pending"}>
            <div className="section-heading">
              <h2 id="results-title" tabIndex={-1}>Analysis</h2>
              <p role="status">
                {analysis.status === "pending" && "Analyzing contracts…"}
                {analysis.status === "ready" && "Analysis complete."}
              </p>
            </div>
            {report && <>
              <div className="report-actions">
                <button type="button" disabled={analysis.status === "pending"} onClick={() => download("shapeproof-report.json", "application/json", formatJsonReport(report, state))}>Export JSON</button>
                <button type="button" disabled={analysis.status === "pending"} onClick={() => download("shapeproof-report.md", "text/markdown", formatMarkdownReport(report, state))}>Export Markdown</button>
              </div>
              <div className="gate-strip"><code>npx shapeproof check --format sarif --write-bundle replay.json</code><CopyButton label="Copy command" getText={() => "npx shapeproof check --format sarif --write-bundle replay.json"} /></div>
              <Report report={report} pending={analysis.status === "pending"} />
            </>}
            {analysis.status === "error" && (
              <p className="panel input-error" role="alert">
                <strong>{analysis.error.field}.</strong> {analysis.error.message}
              </p>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
