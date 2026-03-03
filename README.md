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
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79
```

Apply changes (explicit opt-in):

```bash
bt-seed sync \
  --source-project 9f4f9b42-0d8e-4f56-a640-9f70faec0d2a \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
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
  --bundle ./bundle.json
```

### apply

Apply bundle to destination (idempotent upsert behavior):

```bash
bt-seed apply \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --bundle ./bundle.json
```

Dry run:

```bash
bt-seed apply \
  --dest-project 2d5f53b3-a125-4d23-a04f-8baefb9dba79 \
  --bundle ./bundle.json \
  --dry-run
```

## Params and placeholders

### Do I need params?

**Most of the time, no.** If you just want to copy charts and views from one project to another as-is, skip `--params` entirely:

```bash
bt-seed sync \
  --source-project <source> \
  --dest-project <dest> \
  --apply
```

Built-in placeholders like `${project}` and `${projectName}` (used for project IDs in chart configs) are resolved automatically from `--dest-project`. No params file needed.

**You need a params file when:**

1. Your exported bundle contains **custom placeholders** beyond the built-ins — for example, if you manually edited the bundle to use `${team}` or `${env}` in chart definitions.
2. Your monitor charts reference **agent names** that differ between source and destination projects, and you need to rename or fan-out charts per agent.

If neither applies, you can ignore everything below.

### Built-in placeholders (always available, no params file needed)

These are resolved automatically from the destination project:

| Placeholder | Value |
|---|---|
| `${project}` / `${projectId}` | Destination project ID |
| `${projectName}` | Destination project name |
| `${orgId}` | Destination org ID |

### Params file basics

When you do need a params file, pass it with `--params`:

```bash
bt-seed sync \
  --source-project <source> \
  --dest-project <dest> \
  --params ./params.json \
  --apply
```

The file format depends on `--param-scope`:

#### `--param-scope project` (default)

The params file is keyed by destination project. This lets you keep params for multiple destinations in one file:

```json
{
  "my-staging-project": { "team": "alpha" },
  "my-prod-project":    { "team": "beta" }
}
```

The CLI matches the key against your `--dest-project` value. It tries (in order): the raw CLI input, the resolved project ID, and the resolved project name.

#### `--param-scope explicit`

The params file is flat — no project key nesting:

```json
{
  "team": "alpha"
}
```

### Agent chart parameterization (advanced)

This only applies if your source project has monitor charts that track specific agents, and the destination project uses different agent names.

The params file supports a reserved `charts` section with two fields:

- **`agentMap`**: Renames agent strings. Every occurrence of the source name in chart configs is replaced with the destination name.
- **`agents`**: Fan-out list. If a chart template contains `${agent}`, it is duplicated once per entry, producing one chart per agent.

Example (project-scoped):

```json
{
  "my-dest-project": {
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

- `agentMap` rewrites matching strings across all chart fields (titles, queries, filters, nested config).
- Charts containing `${agent}` are expanded into one chart per `charts.agents` entry.
- Expanded charts get deterministic identity keys and idempotent updates on re-run.

Any unresolved `${...}` placeholders (after built-ins and params are applied) cause the command to fail, so you'll know if you're missing a value.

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
