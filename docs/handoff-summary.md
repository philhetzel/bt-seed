# bt-seed Handoff Summary

## What was built

- A production-ready Node.js + TypeScript CLI for cross-project Braintrust seeding:
  - `export`, `validate`, `diff`, `apply`, `sync`
- Resources supported:
  - monitor custom views (`/v1/view`)
  - monitor charts via `view_data.custom_charts` (`/v1/view`)
  - trace custom views (`/v1/function`, `function_type=custom_view`)
- Strict `${...}` templating with project/explicit param scopes.
- Idempotent diff/apply behavior with create/update/skip summaries.

## Major additions in this phase

1. `sync` command:
- One-command extract + validate + diff, with writes only when `--apply` is set.

2. Chart parameterization:
- Reserved `params.charts` section.
- `${agent}` fan-out expansion (`charts.agents`).
- Legacy string rewrite (`charts.agentMap`) across chart string fields.
- Deterministic custom chart identity derivation from final rendered title.

3. Monitor view collision handling:
- New flags for `sync`, `diff`, `apply`:
  - `--on-view-collision fail` (default)
  - `--on-view-collision suffix --view-name-suffix <suffix>`
- Default fail mode surfaces actionable error instead of silent bad writes.

## Key files

- CLI: `src/cli.ts`
- Chart parameterization: `src/seed/chartParams.ts`
- Collision policy: `src/seed/viewCollisions.ts`
- Tests:
  - `test/chartParams.test.ts`
  - `test/viewCollisions.test.ts`
- Docs:
  - `README.md`
  - `docs/user-guide.md`
  - `docs/identity.md`

## Validation status

- Tests pass locally (`npm test`).
- Build passes (`npm run build`).
- End-to-end chain test validated:
  - source -> `seed-test-2` with `_2` mapping
  - `seed-test-2` -> `seed-test-3` with `_3` mapping
  - idempotent second-hop preview (`create=0 update=0 skip=6`).

## What was done in openai-agent-sdk-supervisor for testing

To validate real chart/agent mapping behavior, a temporary test branch was used in
`/Users/curtisjgalione/git/openai-agent-sdk-supervisor`:

- Branch: `codex/seed-agent-rename-chain`
- Agent name edits for trace generation:
  - `src/agents/deep_agent.py`: supervisor name changed from `Supervisor Agent` to `_2`, then to `_3`
  - `src/agents/math_agent.py`: `MathAgent` changed to `_2`, then to `_3`
  - `src/agents/research_agent.py`: `ResearchAgent` changed to `_2`, then to `_3`
- Batch generation runs:
  - Run 1: `BRAINTRUST_PROJECT=seed-test-2` with `scripts/run_queries.py --num-questions 100 --concurrency 5`
  - Run 2: `BRAINTRUST_PROJECT=seed-test-3` with `scripts/run_queries.py --num-questions 100 --concurrency 5`
- SQL verification confirmed renamed span names in destination projects:
  - `seed-test-2`: `supervisor_2`, `math_2`, `research_2`
  - `seed-test-3`: `supervisor_3`, `math_3`, `research_3`

Note: this testing repo had unrelated local changes present; those were not part of `bt-seed`.

## Known behavior / caveats

- Full-mode view names can collide cross-project at org scope; default behavior now fails fast.
- `sync --bundle-out` writes generated export bundle before destination-specific materialization.
- Existing local changes may be present in `openai-agent-sdk-supervisor`; not part of `bt-seed`.

## Suggested next work

1. Optional managed prune mode for generated charts (explicit opt-in).
2. Optional explicit template authoring helper (convert hardcoded source charts to `${agent}` style).
3. Additional integration tests around collision suffix behavior in full-mode real environments.
