# Braintrust Identity Investigation

This document records the identity/upsert findings used by `bt-seed`.

## Sources inspected

- `docs/openapi.yaml` for canonical REST endpoints and schemas (`/v1/view`, `/v1/function`, `/v1/project`)
- `app-schema/schema.sql` for DB-level uniqueness and key constraints on views/prompts
- Monitor UI code:
  - `app/app/app/[org]/monitor/use-monitor-view.ts`
  - `app/app/app/[org]/monitor/chart-creator/use-chart-creator.ts`
  - `app/app/app/[org]/monitor/chart-config/custom-charts-schema.ts`
- Trace custom view code:
  - `app/utils/custom-view/schema.ts`
  - `app/app/app/[org]/prompt/[prompt]/custom-views/open.ts`

## Findings

1. **Do Monitor charts have stable IDs?**
- Not as first-class API objects.
- There is no dedicated `/v1/monitor-chart` endpoint in the OpenAPI.
- Monitor charts are embedded in `view.view_data.custom_charts` on `view_type="monitor"` views (`ViewData.custom_charts` in OpenAPI).
- Chart IDs are UI-generated strings (often `nanoid`, sometimes `presetId-nanoid`) and are not platform-guaranteed stable IDs across projects.

2. **Do Monitor views have stable IDs?**
- Yes, each view has a UUID `id` (`View.id` in OpenAPI).
- Views are managed via `/v1/view` and `/v1/view/{view_id}`.
- DB constraint: uniqueness is `(object_type, object_id, view_type, name, deleted_at)` in `views` table.

3. **Do trace custom views have stable IDs and versions?**
- Yes.
- Loop-created trace custom views are `function_type="custom_view"` functions.
- They have stable `id` plus `_xact_id` version metadata (`Function` schema in OpenAPI).
- Versioned reads are supported via `version` query parameter (`PromptVersion`/function endpoints).

4. **Are IDs globally unique or scoped?**
- IDs are UUID primary keys for views/functions (effectively globally unique within a deployment).
- Practical access and lookup are permission-scoped (org/project ACLs).
- Cross-project migration should not reuse source IDs; destination creates its own IDs.

5. **Is there an official unique slug/name field?**
- For functions (including `custom_view`), `slug` is the canonical uniqueness key per project (create docs explicitly describe same-slug behavior).
- For views, `name` is unique only within `(object_type, object_id, view_type)` (not global).
- For monitor charts, there is no official chart slug/ID uniqueness contract because charts are nested JSON under a monitor view.

## Identity strategy used in `bt-seed`

- **monitorCustomView**: composite key by view name in the destination monitor scope (org-level monitor views filtered to destination project via options).
- **monitorChart**: composite key `(parentViewName, chartIdentityKey)` where `chartIdentityKey` is derived from chart label + ordinal in a view (because chart IDs are not portable/stable).
- **traceCustomView**: `slug` as primary identity, then patch by `id` once matched.

## API endpoint assumptions (implemented)

- `GET /v1/project/{project_id}` and `GET /v1/project?project_name=...` for project resolution.
- `GET/POST/PATCH /v1/view` and `/v1/view/{view_id}` for monitor view metadata/state.
- `GET/POST/PATCH /v1/function` and `/v1/function/{function_id}` for trace custom views (`function_type="custom_view"`).
- No dedicated monitor chart endpoint; charts are read/written through monitor view `view_data.custom_charts`.

