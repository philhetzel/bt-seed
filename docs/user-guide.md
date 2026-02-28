# bt-seed User Guide

This guide is an operator runbook for seeding Braintrust monitor views/charts and trace custom views across projects.

## 1) Prerequisites

- Node.js `>=20`
- A valid `BRAINTRUST_API_KEY`
- Build the project:

```bash
npm install
npm run build
```

Make `bt-seed` available on your shell path (recommended):

```bash
npm link
```

If you do not want to link, you can run commands via:

```bash
node dist/src/cli.js <command> ...
```

Set auth:

```bash
export BRAINTRUST_API_KEY=...
```

## 2) Core commands

- `export`: extract source project resources into a bundle.
- `validate`: schema-check a bundle.
- `diff`: preview create/update/skip actions against destination.
- `apply`: execute writes (or `--dry-run`).
- `sync`: convenience flow (extract + validate + diff + optional apply).

Default safe path is still multi-step:

1. `export`
2. `validate`
3. `diff`
4. `apply`

## 3) Quickstart (recommended)

```bash
bt-seed export \
  --source-project <source-project> \
  --monitor-mode custom-only \
  --bundle ./bundle.json

bt-seed validate --bundle ./bundle.json

bt-seed diff \
  --dest-project <dest-project> \
  --bundle ./bundle.json \
  --params ./params.json \
  --param-scope project \
  --on-view-collision fail

bt-seed apply \
  --dest-project <dest-project> \
  --bundle ./bundle.json \
  --params ./params.json \
  --param-scope project \
  --on-view-collision fail
```

## 4) `sync` usage

Preview only (no writes):

```bash
bt-seed sync \
  --source-project <source-project> \
  --dest-project <dest-project> \
  --monitor-mode custom-only \
  --params ./params.json \
  --param-scope project
```

Apply writes:

```bash
bt-seed sync \
  --source-project <source-project> \
  --dest-project <dest-project> \
  --monitor-mode custom-only \
  --params ./params.json \
  --param-scope project \
  --apply
```

## 5) Chart parameterization (`params.json`)

`params.json` can include a reserved `charts` block:

```json
{
  "my-destination-project": {
    "charts": {
      "agents": ["agent-b", "agent-c"],
      "agentMap": {
        "agent-a": "agent-b",
        "agent-x": "agent-c"
      }
    }
  }
}
```

Behavior:

- `charts.agents` fan-out:
  - If a custom chart contains `${agent}`, `bt-seed` creates one chart per entry in `charts.agents`.
  - Example: with `agents: ["math_2", "research_2"]`, a template title like `Latency ${agent}` becomes two charts:
    - `Latency math_2`
    - `Latency research_2`

- `charts.agentMap` rewrite:
  - Use this for existing UI-created charts that contain hardcoded source agent names.
  - `bt-seed` replaces matching strings across chart string fields (title, query/filter strings, nested config text).
  - Example:
    - source chart filter: `span_attributes.name = 'MathAgent' ? 1 : null`
    - mapping: `"MathAgent": "math_2"`
    - output filter: `span_attributes.name = 'math_2' ? 1 : null`

- Idempotent identities after rewrite:
  - After substitutions/replacements, `bt-seed` derives each custom chart identity from its final title.
  - This keeps repeated runs stable: the same transformed chart is updated/skipped instead of duplicated.

Practical pattern:

1. If you can author templates, use `${agent}` + `charts.agents`.
2. If charts are already hardcoded from the UI, use `charts.agentMap`.
3. You can combine both in one params block.

## 6) View collision policy (important)

Flags on `sync`, `diff`, `apply`:

- `--on-view-collision fail` (default)
- `--on-view-collision suffix --view-name-suffix <suffix>`

Recommended default:

- Keep `fail` for safety.
- Use `suffix` only when you intentionally want renamed destination monitor views.

Example:

```bash
bt-seed sync \
  --source-project <source-project> \
  --dest-project <dest-project> \
  --monitor-mode full \
  --on-view-collision suffix \
  --view-name-suffix _seed_test_2 \
  --apply
```

## 7) Notes

- `custom-only` exports only custom charts and writes to seeded view names:
  - `<source-view-name> [Seeded custom charts]`
- `sync --bundle-out <path>` writes the generated export bundle (pre-materialization).
- Strict placeholder behavior is enabled; unresolved `${...}` fails the run.
