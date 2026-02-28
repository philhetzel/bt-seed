#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { Command } from "commander";

import { ApiClient } from "./api/client.js";
import { MonitorChartsApi } from "./api/monitorCharts.js";
import { MonitorViewsApi } from "./api/monitorViews.js";
import { TraceCustomViewsApi } from "./api/traceCustomViews.js";
import {
  buildBundle,
  loadBundle,
  saveBundle,
  validateBundle,
  type MonitorExportMode,
  type SeedBundle,
  type SeedResource,
} from "./seed/bundle.js";
import { applySeed, computeDestinationState, formatActionsTable } from "./seed/apply.js";
import { diffResources, summarizeActions } from "./seed/diff.js";
import {
  assertNoUnresolvedPlaceholders,
  resolveParams,
  type ParamScope,
} from "./seed/template.js";
import {
  materializeChartParameterizedResources,
  parseChartsParamConfig,
} from "./seed/chartParams.js";
import {
  resolveMonitorViewCollisions,
  type ViewCollisionMode,
} from "./seed/viewCollisions.js";

const DEFAULT_API_BASE_URL = "https://api.braintrust.dev";

const program = new Command();
program
  .name("bt-seed")
  .description("Seed Braintrust monitor charts and custom views across projects")
  .version("0.1.0");

program
  .command("sync")
  .description("Export from source and sync into destination (preview by default)")
  .requiredOption("--source-project <project>", "Source project id or name")
  .requiredOption("--dest-project <project>", "Destination project id or name")
  .option("--params <path>", "Params JSON path")
  .option("--param-scope <scope>", "Param scope: project|explicit", "project")
  .option(
    "--monitor-mode <mode>",
    "Monitor export mode for source extraction: custom-only|full",
    "custom-only",
  )
  .option("--bundle-out <path>", "Optional path to write generated bundle")
  .option("--apply", "Write changes to destination (default is preview only)")
  .option("--on-view-collision <mode>", "View collision mode: fail|suffix", "fail")
  .option("--view-name-suffix <suffix>", "Suffix used when --on-view-collision=suffix")
  .option("--api-base-url <url>", "Braintrust API base URL", DEFAULT_API_BASE_URL)
  .action(async (opts) => {
    const apiClient = makeApiClient(opts.apiBaseUrl);
    const monitorViewsApi = new MonitorViewsApi(apiClient);
    const traceViewsApi = new TraceCustomViewsApi(apiClient);
    const monitorChartsApi = new MonitorChartsApi(monitorViewsApi);

    const [sourceProject, destProject] = await Promise.all([
      apiClient.resolveProject(opts.sourceProject),
      apiClient.resolveProject(opts.destProject),
    ]);

    const [sourceMonitorViews, sourceTraceCustomViews] = await Promise.all([
      monitorViewsApi.list(sourceProject.id, sourceProject.org_id),
      traceViewsApi.list(sourceProject.id),
    ]);

    const bundle = buildBundle({
      sourceProjectInput: opts.sourceProject,
      sourceProject,
      monitorViews: sourceMonitorViews,
      traceCustomViews: sourceTraceCustomViews,
      monitorMode: normalizeMonitorMode(opts.monitorMode),
    });

    const validation = validateBundle(bundle);
    if (!validation.valid) {
      throw new Error(`Generated bundle failed validation: ${validation.errors.join("; ")}`);
    }

    if (opts.bundleOut) {
      await saveBundle(opts.bundleOut, bundle);
      console.log(`Wrote generated bundle to ${opts.bundleOut}`);
    }

    const materialized = await materializeBundleResources(bundle, {
      paramsPath: opts.params,
      paramScope: normalizeParamScope(opts.paramScope),
      destProjectInput: opts.destProject,
      destProject,
    });
    const resources = await resolveMonitorViewCollisions(materialized, {
      mode: normalizeViewCollisionMode(opts.onViewCollision),
      suffix: opts.viewNameSuffix,
      destination: destProject,
      monitorViewsApi,
    });

    const result = await applySeed({
      project: destProject,
      resources,
      monitorViewsApi,
      monitorChartsApi,
      traceCustomViewsApi: traceViewsApi,
      dryRun: !opts.apply,
    });

    console.log(formatActionsTable(result.actions));
    console.log(
      `\nSummary: create=${result.summary.create} update=${result.summary.update} skip=${result.summary.skip}`,
    );

    if (!opts.apply) {
      console.log("Preview complete. Re-run with --apply to perform writes.");
    }
  });

program
  .command("export")
  .description("Export a source project into a seed bundle")
  .requiredOption("--source-project <project>", "Source project id or name")
  .requiredOption("--bundle <path>", "Output bundle path")
  .option(
    "--monitor-mode <mode>",
    "Monitor export mode: custom-only|full",
    "custom-only",
  )
  .option("--api-base-url <url>", "Braintrust API base URL", DEFAULT_API_BASE_URL)
  .action(async (opts) => {
    const apiClient = makeApiClient(opts.apiBaseUrl);
    const sourceProject = await apiClient.resolveProject(opts.sourceProject);

    const monitorViewsApi = new MonitorViewsApi(apiClient);
    const traceViewsApi = new TraceCustomViewsApi(apiClient);

    const [monitorViews, traceCustomViews] = await Promise.all([
      monitorViewsApi.list(sourceProject.id, sourceProject.org_id),
      traceViewsApi.list(sourceProject.id),
    ]);

    const bundle = buildBundle({
      sourceProjectInput: opts.sourceProject,
      sourceProject,
      monitorViews,
      traceCustomViews,
      monitorMode: normalizeMonitorMode(opts.monitorMode),
    });

    await saveBundle(opts.bundle, bundle);

    const chartCount = bundle.resources.filter((r) => r.resourceType === "monitorChart").length;
    const monitorViewCount = bundle.resources.filter((r) => r.resourceType === "monitorCustomView").length;
    const traceViewCount = bundle.resources.filter((r) => r.resourceType === "traceCustomView").length;

    console.log(`Wrote bundle to ${opts.bundle}`);
    console.log(`Source project: ${sourceProject.name} (${sourceProject.id})`);
    console.log(
      `Resources exported: monitorViews=${monitorViewCount}, monitorCharts=${chartCount}, traceCustomViews=${traceViewCount}`,
    );
  });

program
  .command("validate")
  .description("Validate a seed bundle against schema")
  .requiredOption("--bundle <path>", "Bundle path")
  .action(async (opts) => {
    const raw = await readFile(opts.bundle, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    const result = validateBundle(parsed);
    if (!result.valid) {
      console.error("Bundle is invalid:");
      result.errors.forEach((err) => console.error(`- ${err}`));
      process.exitCode = 1;
      return;
    }
    console.log("Bundle is valid.");
  });

program
  .command("diff")
  .description("Show drift between a bundle and destination project")
  .requiredOption("--dest-project <project>", "Destination project id or name")
  .requiredOption("--bundle <path>", "Bundle path")
  .option("--params <path>", "Params JSON path")
  .option("--param-scope <scope>", "Param scope: project|explicit", "project")
  .option("--on-view-collision <mode>", "View collision mode: fail|suffix", "fail")
  .option("--view-name-suffix <suffix>", "Suffix used when --on-view-collision=suffix")
  .option("--api-base-url <url>", "Braintrust API base URL", DEFAULT_API_BASE_URL)
  .action(async (opts) => {
    const apiClient = makeApiClient(opts.apiBaseUrl);
    const bundle = await loadBundle(opts.bundle);
    const destProject = await apiClient.resolveProject(opts.destProject);

    const materialized = await materializeBundleResources(bundle, {
      paramsPath: opts.params,
      paramScope: normalizeParamScope(opts.paramScope),
      destProjectInput: opts.destProject,
      destProject,
    });

    const monitorViewsApi = new MonitorViewsApi(apiClient);
    const traceViewsApi = new TraceCustomViewsApi(apiClient);
    const resources = await resolveMonitorViewCollisions(materialized, {
      mode: normalizeViewCollisionMode(opts.onViewCollision),
      suffix: opts.viewNameSuffix,
      destination: destProject,
      monitorViewsApi,
    });

    const destination = await computeDestinationState(destProject, monitorViewsApi, traceViewsApi);
    const actions = diffResources(resources, destination);
    const summary = summarizeActions(actions);

    console.log(formatActionsTable(actions));
    console.log(
      `\nSummary: create=${summary.create} update=${summary.update} skip=${summary.skip}`,
    );
  });

program
  .command("apply")
  .description("Apply a seed bundle into a destination project")
  .requiredOption("--dest-project <project>", "Destination project id or name")
  .requiredOption("--bundle <path>", "Bundle path")
  .option("--params <path>", "Params JSON path")
  .option("--param-scope <scope>", "Param scope: project|explicit", "project")
  .option("--dry-run", "Print actions without writing")
  .option("--on-view-collision <mode>", "View collision mode: fail|suffix", "fail")
  .option("--view-name-suffix <suffix>", "Suffix used when --on-view-collision=suffix")
  .option("--api-base-url <url>", "Braintrust API base URL", DEFAULT_API_BASE_URL)
  .action(async (opts) => {
    const apiClient = makeApiClient(opts.apiBaseUrl);
    const bundle = await loadBundle(opts.bundle);
    const destProject = await apiClient.resolveProject(opts.destProject);

    const materialized = await materializeBundleResources(bundle, {
      paramsPath: opts.params,
      paramScope: normalizeParamScope(opts.paramScope),
      destProjectInput: opts.destProject,
      destProject,
    });

    const monitorViewsApi = new MonitorViewsApi(apiClient);
    const monitorChartsApi = new MonitorChartsApi(monitorViewsApi);
    const traceViewsApi = new TraceCustomViewsApi(apiClient);
    const resources = await resolveMonitorViewCollisions(materialized, {
      mode: normalizeViewCollisionMode(opts.onViewCollision),
      suffix: opts.viewNameSuffix,
      destination: destProject,
      monitorViewsApi,
    });

    const result = await applySeed({
      project: destProject,
      resources,
      monitorViewsApi,
      monitorChartsApi,
      traceCustomViewsApi: traceViewsApi,
      dryRun: !!opts.dryRun,
    });

    console.log(formatActionsTable(result.actions));
    console.log(
      `\nSummary: create=${result.summary.create} update=${result.summary.update} skip=${result.summary.skip}`,
    );

    if (opts.dryRun) {
      console.log("Dry-run complete. No writes were performed.");
    }
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

function makeApiClient(apiBaseUrl: string): ApiClient {
  const apiKey = process.env.BRAINTRUST_API_KEY;
  if (!apiKey) {
    throw new Error("BRAINTRUST_API_KEY environment variable is required");
  }

  return new ApiClient({
    apiBaseUrl,
    apiKey,
    logger: (msg) => {
      if (process.env.BT_SEED_DEBUG === "1") {
        console.error(msg);
      }
    },
  });
}

function normalizeParamScope(value: string): ParamScope {
  if (value === "project" || value === "explicit") {
    return value;
  }
  throw new Error(`Invalid --param-scope '${value}'. Use 'project' or 'explicit'.`);
}

function normalizeMonitorMode(value: string): MonitorExportMode {
  if (value === "custom-only" || value === "full") {
    return value;
  }
  throw new Error(`Invalid --monitor-mode '${value}'. Use 'custom-only' or 'full'.`);
}

function normalizeViewCollisionMode(value: string): ViewCollisionMode {
  if (value === "fail" || value === "suffix") {
    return value;
  }
  throw new Error(`Invalid --on-view-collision '${value}'. Use 'fail' or 'suffix'.`);
}

async function materializeBundleResources(
  bundle: SeedBundle,
  opts: {
    paramsPath?: string;
    paramScope: ParamScope;
    destProjectInput: string;
    destProject: { id: string; name: string; org_id: string };
  },
): Promise<SeedResource[]> {
  const paramsDoc = opts.paramsPath
    ? (JSON.parse(await readFile(opts.paramsPath, "utf8")) as unknown)
    : {};

  const scopedParams = resolveParamsWithFallbacks(paramsDoc, opts.paramScope, [
    opts.destProjectInput,
    opts.destProject.id,
    opts.destProject.name,
  ]);

  const builtinParams: Record<string, unknown> = {
    project: opts.destProject.id,
    projectId: opts.destProject.id,
    projectName: opts.destProject.name,
    orgId: opts.destProject.org_id,
  };

  const mergedParams = { ...scopedParams, ...builtinParams };
  const chartsConfig = parseChartsParamConfig(scopedParams.charts);
  const materialized = materializeChartParameterizedResources(
    bundle.resources,
    mergedParams,
    chartsConfig,
  );
  assertNoUnresolvedPlaceholders(materialized);
  return materialized;
}

function resolveParamsWithFallbacks(
  paramsDoc: unknown,
  scope: ParamScope,
  keys: string[],
): Record<string, unknown> {
  if (scope === "explicit") {
    return resolveParams(paramsDoc, scope, "");
  }

  let lastError: Error | null = null;
  for (const key of keys) {
    try {
      return resolveParams(paramsDoc, "project", key);
    } catch (err) {
      lastError = err as Error;
    }
  }

  if (lastError) {
    throw lastError;
  }

  return {};
}
