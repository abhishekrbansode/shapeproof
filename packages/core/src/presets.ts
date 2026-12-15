import type { ContractInput } from "./report.js";
import type { Consumer } from "./rules.js";

export interface IncidentPreset {
  readonly id: string;
  readonly title: string;
  readonly baseline: ContractInput;
  readonly candidate: ContractInput;
  readonly consumers: readonly Consumer[];
}

function freezePreset<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezePreset(child);
    Object.freeze(value);
  }
  return value;
}

function treeSchema(kinds: readonly string[]) {
  return {
    $ref: "#/$defs/node",
    $defs: {
      node: {
        type: "object",
        required: ["kind", "children"],
        properties: {
          kind: { oneOf: kinds.map(kind => ({ const: kind })) },
          children: { type: "array", items: { $ref: "#/$defs/node" } },
        },
      },
    },
  };
}

export const incidentPresets: readonly IncidentPreset[] = freezePreset([
  {
    id: "payment-webhook",
    title: "Payment Webhook amount Int→String Coercion & currency Null Break",
    baseline: { payload: { data: { amount: 1250, currency: "USD" } } },
    candidate: { payload: { data: { amount: "1250", currency: null } } },
    consumers: [{
      name: "ledger",
      rules: [
        { path: "$.data.amount", predicate: "integer > 0" },
        { path: "$.data.currency", predicate: "string" },
      ],
    }],
  },
  {
    id: "auth-token",
    title: "Auth Token org_id Nullable Regression",
    baseline: { payload: { org_id: "acme" } },
    candidate: { payload: { org_id: null } },
    consumers: [{ name: "tenant router", rules: [{ path: "$.org_id", predicate: "string" }] }],
  },
  {
    id: "orders-pagination",
    title: "Orders Pagination Array→Cursor Shift",
    baseline: { payload: { orders: [{ id: 7 }] } },
    candidate: { payload: { orders: { items: [{ id: 7 }], next_cursor: "p2" } } },
    consumers: [{ name: "index-based reader", rules: [{ path: "$.orders[0].id", predicate: "integer" }] }],
  },
  {
    id: "recursive-schema",
    title: "Recursive Schema $ref Cycle & Union Narrowing",
    baseline: { schema: treeSchema(["leaf", "branch"]), payload: { kind: "leaf", children: [] } },
    candidate: { schema: treeSchema(["leaf"]), payload: { kind: "leaf", children: [] } },
    consumers: [{ name: "tree reader", rules: [{ path: "$.kind", predicate: "string" }] }],
  },
] satisfies IncidentPreset[]);
