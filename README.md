# bt-seed

`bt-seed` is a Node.js + TypeScript CLI that seeds Braintrust project environments by copying:

- Monitor page charts
- Monitor custom views (`view_type=monitor`)
- Trace custom views (Loop-generated `function_type=custom_view`)

from a source project to a destination project with placeholder parameterization.

## Install

```bash
npm install
npm run build
```

Run from source:

```bash
npm run dev -- --help
```

Run compiled binary:

```bash
./dist/cli.js --help
```

Or after global/local package linking, as `bt-seed`.

## Required auth

`BRAINTRUST_API_KEY` must be set:

```bash
export BRAINTRUST_API_KEY=...
```

Optional API base URL for hybrid/self-hosted deployments:

```bash
--api-base-url https://your-control-plane.example.com
```

## Commands

Default recommended flow remains multi-step:

1. `export`
2. `validate`
3. `diff`
4. `apply`

For convenience, `sync` runs extraction + validation + diff in one command, and only writes when `--apply` is set.

Monitor view collision handling (applies to `sync`, `diff`, `apply`):

- `--on-view-collision fail` (default): fail with actionable error on cross-project monitor view name collisions.
- `--on-view-collision suffix --view-name-suffix <suffix>`: append suffix to colliding monitor view names and remap chart parent references.

### sync

Export from source and sync into destination in one command.

Preview only (default, no writes):

```bash
bt-seed sync \
  --source-project 9f4f9b42-0d8e-4f56-a640-9f70faec0d2a \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --monitor-mode custom-only \
  --params ./params.json \
  --param-scope project
```

Apply changes (explicit opt-in):

```bash
bt-seed sync \
  --source-project 9f4f9b42-0d8e-4f56-a640-9f70faec0d2a \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --monitor-mode custom-only \
  --on-view-collision suffix \
  --view-name-suffix _seed_test_2 \
  --params ./params.json \
  --param-scope project \
  --apply
```

Optional: persist generated bundle for audit/reuse:

```bash
bt-seed sync \
  --source-project 9f4f9b42-0d8e-4f56-a640-9f70faec0d2a \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --bundle-out ./bundle.generated.json
```

### export

Export resources from source project into a bundle:

```bash
bt-seed export \
  --source-project 9f4f9b42-0d8e-4f56-a640-9f70faec0d2a \
  --monitor-mode custom-only \
  --bundle ./bundle.json
```

`--monitor-mode` options:

- `custom-only` (default): export only custom monitor charts. These are placed into dedicated seeded monitor views named `<source-view-name> [Seeded custom charts]`.
- `full`: export both custom and preset/default monitor charts under original monitor view names.

### validate

Validate bundle against JSON schema:

```bash
bt-seed validate --bundle ./bundle.json
```

### diff

Preview create/update/skip actions on destination:

```bash
bt-seed diff \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --bundle ./bundle.json \
  --params ./params.json \
  --param-scope project \
  --on-view-collision fail
```

### apply

Apply bundle to destination (idempotent upsert behavior):

```bash
bt-seed apply \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --bundle ./bundle.json \
  --params ./params.json \
  --param-scope project \
  --on-view-collision fail
```

Dry run:

```bash
bt-seed apply \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --bundle ./bundle.json \
  --params ./params.json \
  --param-scope project \
  --dry-run
```

## Params and placeholders

Placeholders use `${...}` syntax in bundle fields.

Built-in placeholders always available:

- `${project}` / `${projectId}`: destination project id
- `${projectName}`: destination project name
- `${orgId}`: destination org id

### `--param-scope project`

`params.json` is keyed by destination project key:

```json
{
  "project-abc": { "agents": ["agent-a", "agent-b"], "team": "alpha" },
  "project-xyz": { "agents": ["agent-x", "agent-y"], "team": "beta" }
}
```

The CLI tries keys in this order: `--dest-project` raw input, resolved project id, resolved project name.

### `--param-scope explicit`

Top-level params object is used directly:

```json
{
  "agents": ["agent-a", "agent-b"],
  "env": "prod"
}
```

Strict mode is enabled: any unresolved `${...}` placeholders cause failure.

### `charts` reserved params section

`params.json` may include a reserved `charts` object for monitor-chart parameterization (used by `diff`, `apply`, and `sync`).

Supported fields:

- `agents`: list of destination agent names for `${agent}` fan-out.
- `agentMap`: optional source->destination string replacement map for legacy hardcoded charts.

Project-scoped example:

```json
{
  "project-xyz": {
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

- Any monitor chart containing `${agent}` is expanded into one chart per `charts.agents` entry.
- Expansion applies across all chart string fields (for example title, query/filter text, nested config strings).
- `agentMap` rewrites matching source strings across all chart string fields.
- Expanded charts get deterministic identity keys and idempotent updates on re-run.

## Bundle format

Bundle shape is defined in:

- `src/schema/bundle.schema.json`

Top-level fields:

- `bundleVersion`
- `generatedAt`
- `sourceProject`
- `resources[]` of:
  - `monitorCustomView`
  - `monitorChart`
  - `traceCustomView`

## Idempotency and diff

- `diff` prints create/update/skip by resource identity.
- `apply` performs upserts:
  - create if missing
  - patch/update when definitions differ
  - skip when already matching

## Hybrid deployment note

For custom trace view rendering in restricted outbound environments, allowlist:

- `https://www.braintrustsandbox.dev`

(Braintrust docs: custom views are rendered in a sandboxed iframe hosted there.)

## Assumptions about Braintrust API endpoints

This tool uses the following endpoints:

- `GET /v1/project/{project_id}`
- `GET /v1/project?project_name=...`
- `GET/POST/PATCH /v1/view`
- `GET/POST/PATCH /v1/function`

Important assumption:

- There is no first-class monitor-chart endpoint. Monitor charts are stored in `view_data.custom_charts` on monitor views and are managed through `/v1/view`.

See `docs/identity.md` for investigation details and identity rationale.

## Test

```bash
npm test
```

Current tests cover:

- templating resolution behavior
- diff classification behavior
- custom-only bundle export behavior

## Additional docs

- Operator runbook: `docs/user-guide.md`
- Developer handoff summary: `docs/handoff-summary.md`
