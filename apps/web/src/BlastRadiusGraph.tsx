import { useId, useState } from "react";
import type { Finding, RuleOutcome, RuleResult, UnifiedAnalysisReport } from "@shapeproof/core";

type Tone = "breaking" | "warning" | "safe" | "neutral";

interface GraphNode {
  id: string;
  label: string;
  status: string;
  tone: Tone;
  details: string[];
}

interface FindingNode extends GraphNode {
  pointers: string[];
}

interface ConsumerNode extends GraphNode {
  failedRuleCount: number;
}

interface GraphEdge {
  from: string;
  to: string;
  tone: Tone;
}

const tonePriority: Tone[] = ["breaking", "warning", "safe", "neutral"];

function strongestTone(tones: Tone[]): Tone {
  return tonePriority.find(tone => tones.includes(tone)) ?? "neutral";
}

function observation(outcome: RuleOutcome | null): string {
  if (outcome === null) return "Unscored";
  return outcome.status === "missing" ? "missing" : JSON.stringify(outcome.value);
}

function ruleDetail(result: RuleResult): string {
  const { rule, baseline, candidate, issue } = result;
  return `${rule.path} · ${rule.predicate} · ${issue ?? `${observation(baseline)} → ${observation(candidate)}`}`;
}

function ruleTone(result: RuleResult, hasRisk: boolean): Tone {
  if (result.baseline?.passed === true && result.candidate?.passed === false) return "breaking";
  if (result.baseline?.passed === false || result.candidate?.passed === false || hasRisk || result.issue) return "warning";
  return result.candidate?.passed === true ? "safe" : "neutral";
}

function findingDetail(finding: Finding): string {
  return `${finding.pointer || '"" (root)'} · ${finding.kind} · ${finding.baseline} → ${finding.candidate}`;
}

export function deriveBlastRadiusGraph(report: UnifiedAnalysisReport) {
  const { findings, impact, verdict } = report;
  const candidate: GraphNode = {
    id: "candidate", label: "Candidate Payload / Schema",
    status: verdict === "breaking" ? "Breaking" : verdict === "safe" ? "Compatible" : "Incomplete",
    tone: verdict === "breaking" ? "breaking" : verdict === "safe" ? "safe" : "warning",
    details: [],
  };

  const byPointer = new Map<string, Finding[]>();
  for (const finding of findings) {
    const group = byPointer.get(finding.pointer) ?? [];
    group.push(finding);
    byPointer.set(finding.pointer, group);
  }
  const pointers = [...byPointer.keys()];
  function findingNode(id: string, label: string, paths: string[]): FindingNode {
    const changes = paths.flatMap(pointer => byPointer.get(pointer) ?? []);
    const breaking = changes.some(finding => finding.severity === "breaking");
    return {
      id, label, pointers: paths, tone: breaking ? "breaking" : "safe",
      status: breaking ? "Breaking" : "Safe",
      details: changes.map(findingDetail),
    };
  }
  const findingNodes = pointers.slice(0, 5).map(pointer =>
    findingNode(`finding:${pointer}`, pointer || '"" (root)', [pointer]));
  if (pointers.length > 5) {
    const remaining = pointers.slice(5);
    findingNodes.push(findingNode("more", `+${remaining.length} more`, remaining));
  }

  const unchanged: FindingNode = {
    id: "unchanged", pointers: [],
    label: pointers.length ? "No linked changes" : verdict === "incomplete" ? "No changes reported" : "No semantic changes",
    status: verdict === "incomplete" ? "Incomplete" : "Unchanged",
    tone: verdict === "incomplete" ? "warning" : "safe", details: [],
  };
  const consumerNodes: ConsumerNode[] = [];
  const downstreamEdges: GraphEdge[] = [];
  const linkedDetails = new Map<string, string[]>();

  for (const consumer of impact.consumers) {
    const risks = new Set(impact.possibleViolations.filter(risk => risk.consumer === consumer.name).map(risk => risk.ruleIndex));
    const rules = consumer.rules.map((result, index) => ({
      result, tone: ruleTone(result, risks.has(index)), detail: ruleDetail(result),
    }));
    const tone = strongestTone(rules.map(rule => rule.tone));
    const failedRuleCount = rules.filter(rule => rule.result.candidate?.passed === false).length;
    const failedLabel = `${failedRuleCount} failed ${failedRuleCount === 1 ? "rule" : "rules"}`;
    const status = tone === "breaking" ? failedLabel : tone === "warning"
      ? failedRuleCount ? "Pre-existing failure" : risks.size ? "Schema risk" : "Baseline / rule risk"
      : tone === "safe" ? "Passing" : "Unscored";
    const id = `consumer:${consumer.name}`;
    const details = [...rules].sort((a, b) => tonePriority.indexOf(a.tone) - tonePriority.indexOf(b.tone)).map(rule => rule.detail);
    consumerNodes.push({ id, label: consumer.name, status, tone, failedRuleCount, details });

    const links = findingNodes.flatMap(node => {
      const connected = rules.filter(rule => node.pointers.some(pointer => rule.result.findingPointers.includes(pointer)));
      return connected.length ? [{ node, connected }] : [];
    });
    const unlinkedRisks = rules.filter(rule => !rule.result.findingPointers.length &&
      (rule.tone === "breaking" || rule.tone === "warning"));
    if (!links.length || unlinkedRisks.length) {
      links.push({ node: unchanged, connected: links.length ? unlinkedRisks : rules });
    }
    for (const { node, connected } of links) {
      downstreamEdges.push({ from: node.id, to: id, tone: strongestTone(connected.map(rule => rule.tone)) });
      const details = linkedDetails.get(node.id) ?? [];
      details.push(...connected.map(rule => rule.detail));
      linkedDetails.set(node.id, details);
    }
  }

  if (!findingNodes.length || downstreamEdges.some(edge => edge.from === unchanged.id)) findingNodes.push(unchanged);
  for (const node of findingNodes) {
    const details = linkedDetails.get(node.id);
    if (details?.length) node.details = [...new Set(details)];
    if (!node.details.length) node.details = [node.label];
  }
  const edges: GraphEdge[] = [
    ...findingNodes.map(node => ({ from: candidate.id, to: node.id, tone: node.tone })),
    ...downstreamEdges,
  ];
  return {
    candidate, findingNodes, consumerNodes, edges,
    percentage: impact.blastRadius.status === "scored" ? Math.round(impact.blastRadius.percentage) : null,
  };
}

const graphWidth = 700;
const nodeWidth = 188;
const rowHeight = 64;
const columnX = [4, 256, 508];

interface PositionedNode extends GraphNode {
  x: number;
  y: number;
  slot: string;
}

function placeNodes(nodes: GraphNode[], column: number, rows: number): PositionedNode[] {
  return nodes.map((node, index) => ({
    ...node, x: columnX[column], y: 30 + (rows - nodes.length) * rowHeight / 2 + (index + .5) * rowHeight,
    slot: column === 1 ? `${column}-${index}` : node.id,
  }));
}

function flowPath(from: PositionedNode, to: PositionedNode) {
  const start = from.x + nodeWidth;
  const middle = (start + to.x) / 2;
  return `M ${start} ${from.y} C ${middle} ${from.y}, ${middle} ${to.y}, ${to.x} ${to.y}`;
}

function shortLabel(label: string) {
  const characters = Array.from(label);
  return characters.length > 23 ? `${characters.slice(0, 22).join("")}…` : label;
}

export function BlastRadiusGraph({ report }: { report: UnifiedAnalysisReport }) {
  const graph = deriveBlastRadiusGraph(report);
  const [selection, setSelection] = useState<string | null>(null);
  const labelClip = useId();
  const rows = Math.max(2, graph.findingNodes.length, graph.consumerNodes.length);
  const nodes = [
    ...placeNodes([graph.candidate], 0, rows),
    ...placeNodes(graph.findingNodes, 1, rows),
    ...placeNodes(graph.consumerNodes, 2, rows),
  ];
  const byId = new Map(nodes.map(node => [node.id, node]));
  const selected = selection === null ? undefined : byId.get(selection);
  const connectedFindings = new Set(graph.edges.filter(edge => edge.to === selected?.id).map(edge => edge.from));
  const radius = graph.percentage === null ? "Blast radius unscored" : `${graph.percentage}% blast radius`;

  return (
    <section className="panel report-panel blast-graph" aria-label="Contract Blast-Radius Graph">
      <div className="panel-heading">
        <h3>Contract Blast-Radius Graph</h3>
        <span className={`graph-radius graph-${graph.percentage === null ? "neutral" : graph.percentage > 0 ? "breaking" : "safe"}`} aria-live="polite">{radius}</span>
      </div>
      <div className="graph-scroll">
        <svg className="graph-svg" viewBox={`0 0 ${graphWidth} ${30 + rows * rowHeight}`} role="group" aria-label="Candidate contract, changed paths, and downstream consumers">
          <defs><clipPath id={labelClip}><rect x="12" y="-20" width={nodeWidth - 24} height="22" /></clipPath></defs>
          <g className="graph-columns" aria-hidden="true">
            <text x={columnX[0]} y="16">Contract</text>
            <text x={columnX[1]} y="16">Changed paths</text>
            <text x={columnX[2]} y="16">Consumers</text>
          </g>
          {graph.edges.map(edge => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            if (!from || !to) return null;
            const highlighted = selected && (edge.from === selected.id || edge.to === selected.id ||
              (edge.from === graph.candidate.id && connectedFindings.has(edge.to)));
            return <path key={`${from.slot}:${to.slot}`} d={flowPath(from, to)} aria-hidden="true"
              className={`graph-edge graph-${edge.tone}${selected ? highlighted ? " graph-edge-active" : " graph-edge-dim" : ""}`} />;
          })}
          {nodes.map(node => {
            const isCandidate = node.id === graph.candidate.id;
            const active = selected?.id === node.id;
            const toggle = () => setSelection(active ? null : node.id);
            return (
              <g key={node.slot} transform={`translate(${node.x} ${node.y})`}
                className={`graph-node graph-${node.tone}${active ? " graph-node-active" : ""}`}
                role={isCandidate ? "group" : "button"} tabIndex={isCandidate ? undefined : 0}
                aria-label={`${node.label}, ${node.status}`} aria-pressed={isCandidate ? undefined : active}
                onClick={isCandidate ? undefined : toggle} onKeyDown={isCandidate ? undefined : event => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    toggle();
                  }
                }}>
                <title>{`${node.label} · ${node.status}`}</title>
                <rect className="graph-card" x="0" y={isCandidate ? -36 : -24} width={nodeWidth} height={isCandidate ? 72 : 48} rx="8" />
                {isCandidate ? <text className="graph-label" x="12" y="-16"><tspan>Candidate Payload</tspan><tspan x="12" dy="15">/ Schema</tspan></text> :
                  <text className={`graph-label${node.id.startsWith("finding:") ? " graph-pointer" : ""}`} x="12" y="-3" clipPath={`url(#${labelClip})`}>{shortLabel(node.label)}</text>}
                {isCandidate && <rect className="graph-badge" x="12" y="8" width="92" height="20" rx="5" />}
                <text className="graph-status" x={isCandidate ? 19 : 12} y={isCandidate ? 22 : 13}>{node.status}</text>
              </g>
            );
          })}
          {!graph.consumerNodes.length && <text className="graph-empty" x={columnX[2]} y={30 + rows * rowHeight / 2}>No consumers configured</text>}
        </svg>
      </div>
      <div className="graph-detail" role="status" tabIndex={0} aria-label="Selected graph node details">
        {selected ? selected.details.join("  |  ") || selected.status : "Select a changed path or consumer to inspect its rules."}
      </div>
    </section>
  );
}
