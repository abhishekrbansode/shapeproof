# ShapeProof product specification

## Problem

An API can return HTTP 200 and a webhook can arrive on time even after its payload changes. A payment amount that changes from an integer to a string still parses as JSON. A consumer that adds amounts can then concatenate strings and silently corrupt a total. ShapeProof compares producer outputs before release, identifies the consumer assumptions at risk, and turns those assumptions into executable checks.

## Core capabilities

1. **Semantic diff.** The baseline describes outputs an existing reader can handle. A change is **Breaking** when the candidate permits a value or omission outside that contract. It is **Safe/Additive** when every candidate output remains acceptable, including extra fields on an open object. Each finding carries a stable kind, baseline and candidate summaries, and an RFC 6901 pointer. Payload inference describes observations. An explicit schema supplies guarantees such as required fields, closed objects and union branches. Unsupported or unresolved comparisons produce an incomplete-analysis diagnostic and cannot yield a safe verdict.
2. **Consumer Impact Simulator.** Each named consumer declares required paths and predicates, for example `$.data.amount: integer > 0`. The initial path grammar supports root, dot members, quoted bracket members and numeric array indexes. Lookup uses own members only. Missing values fail required rules, and present nulls are tested against the predicate. Evaluate each rule on both fixtures and show pass/fail with the observed value or a missing marker. For schema-only inputs, report possible violations separately. With paired fixtures, blast radius is the percentage of configured consumers with at least one pass-to-fail rule, counting each consumer once. Show the numerator, denominator and pre-existing failures. With no consumers or no fixture pair, show “unscored.”
3. **Instant Fix Synthesizer.** Emit a copyable Zod guard for the selected baseline consumer contract and a Vitest regression test using the fixture pair. For a payment regression, the guard enforces a positive integer at the nested amount path. The test asserts that the baseline passes and that the candidate satisfies the same expectation. It fails on the incident fixture and passes once the producer restores the contract. Preserve presence, nullability and value predicates during generation. If a constraint cannot be represented faithfully, identify it and suppress the affected snippet.

## Built-in Web Studio incidents

Each preset loads a baseline, candidate and named consumer rule so a reader can reproduce the finding immediately.

| Preset | Baseline → candidate | Expected result |
| --- | --- | --- |
| Payment Webhook amount Int→String Coercion & currency Null Break | Under `data`, `amount: 1250` → `"1250"` and `currency: "USD"` → `null` | Both fields break. A ledger requiring a positive integer and a string fails two rules and counts once. |
| Auth Token org_id Nullable Regression | Required `org_id: "acme"` → present `org_id: null` | A tenant router requiring a string fails at `/org_id`. The field is present in both tokens. |
| Orders Pagination Array→Cursor Shift | `orders: [{id: 7}]` → `orders: {items: [{id: 7}], next_cursor: "p2"}` | The container changes type. An index-based reader loses `$.orders[0].id`. |
| Recursive Schema $ref Cycle & Union Narrowing | A tree's children reference its node schema. A disjoint output union for node kind shrinks from `leaf | branch` to `leaf`. Both fixtures contain the same leaf. | Traversal terminates, narrowing is safe for existing readers, and a string-kind rule passes on both fixtures. |

## Edge-case threat matrix

| Case | Decision rule | Acceptance check |
| --- | --- | --- |
| Recursive local `$ref` cycles | Compare pairs of resolved nodes with cycle tracking. Continue checking sibling constraints. | Equivalent self-references terminate with no findings. A changed sibling type is reported. |
| `oneOf` / `anyOf` narrowing and widening | Compare accepted value sets under exactly-one / at-least-one semantics. Output narrowing is safe. Widening breaks when it introduces a previously invalid output. | Adding an identical branch to a single-branch `oneOf` excludes its former matches. The same edit to `anyOf` preserves them. |
| Nullable vs. optional | Track membership of `null` independently of required presence. | Allowing null on a required string and allowing omission of a non-null string produce distinct breaking findings. |
| Integer → string coercion | Compare JSON types without implicit conversion. | `1250` passes an integer rule and `"1250"` fails, even when its digits parse. |
| RFC 6901 escaping | Encode each member token by replacing `~` with `~0` and then `/` with `~1`. Decode in reverse order. | The literal key `a~/b` round-trips as `/a~0~1b`; the root pointer is the empty string. |
| Prototype-pollution keys | Keep keys such as `__proto__` and `constructor` as literal data using own-member lookup and safe key storage. | Both keys round-trip through inference, path lookup and emitted guards without mutating prototypes or resolving inherited values. |
