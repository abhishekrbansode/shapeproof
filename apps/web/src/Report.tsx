import { useEffect, useRef, useState } from "react";
import type { ConsumerResult, RuleOutcome, UnifiedAnalysisReport } from "@shapeproof/core";
import { BlastRadiusGraph } from "./BlastRadiusGraph.js";

export function CopyButton({ label, getText, className }: {
  label: string;
  getText: () => string;
  className?: string;
}) {
  const [feedback, setFeedback] = useState("");
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    window.clearTimeout(timer.current);
    setFeedback("");
    let value: string;
    try {
      value = getText();
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Could not prepare the text.");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("Copied");
      timer.current = window.setTimeout(() => setFeedback(""), 1800);
    } catch {
      setFeedback("Could not copy. Select and copy the text manually.");
    }
  }

  return (
    <div className={`copy-action ${className ?? ""}`}>
      <button type="button" onClick={() => void copy()}>{feedback === "Copied" ? feedback : label}</button>
      <span className={feedback === "Copied" ? "visually-hidden" : "copy-message"} role="status">
        {feedback}
      </span>
    </div>
  );
}

function Badge({ tone, children }: { tone: "danger" | "good" | "neutral"; children: string }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

function outcomeText(outcome: RuleOutcome | null) {
  if (outcome === null) return "Unscored";
  const observed = outcome.status === "missing" ? "missing" : JSON.stringify(outcome.value);
  return `${outcome.passed ? "Pass" : "Fail"} · ${observed}`;
}

function ConsumerStatus({ consumer }: { consumer: ConsumerResult }) {
  const fails = consumer.rules.some(rule => rule.candidate?.passed === false);
  const hasIssue = consumer.rules.some(rule => rule.issue);
  const hasScore = consumer.rules.some(rule => rule.candidate !== null);
  return (
    <div className="consumer">
      <div className="panel-heading">
        <h4>{consumer.name}</h4>
        {fails ? <Badge tone="danger">Fail</Badge> : hasIssue ? <Badge tone="neutral">Invalid rules</Badge> :
          hasScore ? <Badge tone="good">Pass</Badge> : <Badge tone="neutral">Unscored</Badge>}
      </div>
      <ul className="rule-list">
        {consumer.rules.map((result, index) => (
          <li key={index}>
            <code>{result.rule.path}</code> <span>{result.rule.predicate}</span>
            <div className="rule-outcome">
              {result.issue ?? `Baseline ${outcomeText(result.baseline)} → Candidate ${outcomeText(result.candidate)}`}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Report({ report, pending = false }: { report: UnifiedAnalysisReport; pending?: boolean }) {
  return (
    <>
      <BlastRadiusGraph report={report} />
      {!pending && <ReportDetails report={report} />}
    </>
  );
}

function ReportDetails({ report }: { report: UnifiedAnalysisReport }) {
  const { findings, diagnostics, impact, snippets, verdict } = report;
  const radius = impact.blastRadius;
  const percentage = radius.status === "scored" ? Math.round(radius.percentage) : null;

  return (
    <>
      <section className="panel report-panel" aria-labelledby="findings-title">
        <div className="panel-heading">
          <h3 id="findings-title">Findings</h3>
          {verdict === "breaking" ? <Badge tone="danger">Breaking changes</Badge> :
            verdict === "safe" ? <Badge tone="good">Compatible</Badge> : <Badge tone="neutral">Incomplete</Badge>}
        </div>
        {findings.length ? (
          <table>
            <thead>
              <tr><th>Severity</th><th>JSON Pointer</th><th>Change</th><th>Baseline → Candidate</th></tr>
            </thead>
            <tbody>
              {findings.map((finding, index) => (
                <tr key={index}>
                  <td>{finding.severity === "breaking" ? <Badge tone="danger">Breaking</Badge> : <Badge tone="good">Safe</Badge>}</td>
                  <td><code>{finding.pointer || '"" (root)'}</code></td>
                  <td>{finding.kind}</td>
                  <td><code>{finding.baseline}</code> <span aria-label="to">→</span> <code>{finding.candidate}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">No semantic changes found.</p>}
        {diagnostics.length > 0 && (
          <ul className="detail-list">
            {diagnostics.map((diagnostic, index) => (
              <li key={index}>{diagnostic.side} <code>{diagnostic.pointer || '"" (root)'}</code> · {diagnostic.message}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel report-panel" aria-labelledby="radius-title">
        <div className="panel-heading">
          <h3 id="radius-title">Blast Radius</h3>
          <span className="radius-percent">{percentage === null ? "Unscored" : `${percentage}%`}</span>
        </div>
        {radius.status === "scored" ? (
          <div className="radius">
            <meter min={0} max={radius.denominator} value={radius.numerator} aria-label="Consumers with new failures" />
            <p><strong>{radius.numerator} / {radius.denominator}</strong> consumers with new failures</p>
          </div>
        ) : <p className="muted">A score requires paired payloads and at least one consumer.</p>}
        <div className="impact">
          <h4>Consumer impact</h4>
          {impact.consumers.length ? impact.consumers.map((consumer, index) => (
            <ConsumerStatus key={index} consumer={consumer} />
          )) : <p className="muted">No consumers configured.</p>}
        </div>
        <div className="impact-details">
          <div>
            <h4>Pre-existing failures</h4>
            {impact.preExistingFailures.length ? (
              <ul className="detail-list">
                {impact.preExistingFailures.map((failure, index) => (
                  <li key={index}>{failure.consumer} · <code>{failure.path}</code></li>
                ))}
              </ul>
            ) : <p className="muted">{radius.status === "scored" ? "None observed" : "Unscored"}</p>}
          </div>
          <div>
            <h4>Schema risks</h4>
            {impact.possibleViolations.length ? (
              <ul className="detail-list">
                {impact.possibleViolations.map((risk, index) => (
                  <li key={index}>
                    {risk.consumer} · <code>{risk.path}</code> · {risk.reason === "candidate-may-violate"
                      ? "Candidate schema may violate the rule."
                      : "Candidate schema analysis is incomplete."}
                  </li>
                ))}
              </ul>
            ) : <p className="muted">{radius.status === "scored" ? "Fixture-based evaluation" : "None reported"}</p>}
          </div>
        </div>
      </section>

      <section className="panel report-panel fixes" aria-labelledby="fixes-title">
        <div className="panel-heading">
          <h3 id="fixes-title">Repair kit</h3>
          {snippets && <span className="muted">{snippets.consumer}</span>}
        </div>
        {snippets ? (
          <>
            <p className="fix-context">Apply a guard to reject this incompatible candidate, and keep the regression test to prevent a repeat.</p>
            {findings.some(finding => finding.severity === "breaking") && <div className="before-after"><div><strong>Before · baseline</strong><span>Known consumer contract</span></div><span aria-hidden="true">→</span><div className="before-after-broken"><strong>After · candidate</strong><span>Breaking change detected</span></div></div>}
            <Snippet title="Zod guard" code={snippets.guard} />
            <Snippet title="Vitest regression test" code={snippets.regressionTest} />
            {snippets.issues.length > 0 && (
              <ul className="detail-list">
                {snippets.issues.map((issue, index) => <li key={index}>{issue.message}</li>)}
              </ul>
            )}
          </>
        ) : <p className="muted">Add a consumer to generate fixes.</p>}
      </section>
    </>
  );
}

function Snippet({ title, code }: { title: string; code: string | null }) {
  return (
    <div className="snippet">
      <div className="panel-heading">
        <h4>{title}</h4>
        {code && <CopyButton label="Copy" getText={() => code} />}
      </div>
      {code ? <pre><code>{code}</code></pre> : <p className="muted">Unavailable for these inputs.</p>}
    </div>
  );
}
