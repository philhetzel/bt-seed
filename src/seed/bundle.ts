import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Ajv } from "ajv";
import ajvFormats from "ajv-formats";
import type { FormatsPluginOptions } from "ajv-formats";

import bundleSchema from "../schema/bundle.schema.json" with { type: "json" };
import type { BraintrustProject } from "../api/client.js";
import {
  flattenChartsForView,
  type MonitorChart,
  type ChartConfig,
} from "../api/monitorCharts.js";
import type { MonitorView } from "../api/monitorViews.js";
import type { TraceCustomView } from "../api/traceCustomViews.js";

export const CURRENT_BUNDLE_VERSION = "1.0.0";
export const CUSTOM_ONLY_VIEW_SUFFIX = " [Seeded custom charts]";
export type MonitorExportMode = "custom-only" | "full";

export interface SeedBundleSourceProject {
  input: string;
  id: string;
  name: string;
  orgId: string;
}

export interface MonitorChartResource {
  resourceType: "monitorChart";
  identity: {
    parentViewName: string;
    key: string;
  };
  parentViewName: string;
  index: number;
  kind: "custom" | "preset";
  presetId?: string;
  config?: ChartConfig;
}

export interface MonitorCustomViewResource {
  resourceType: "monitorCustomView";
  identity: {
    name: string;
  };
  name: string;
  options: unknown;
  viewData: {
    search?: unknown;
  };
}

export interface TraceCustomViewResource {
  resourceType: "traceCustomView";
  identity: {
    slug: string;
  };
  name: string;
  slug: string;
  description?: string | null;
  tags?: string[] | null;
  function_data: unknown;
}

export type SeedResource =
  | MonitorChartResource
  | MonitorCustomViewResource
  | TraceCustomViewResource;

export interface SeedBundle {
  bundleVersion: string;
  generatedAt: string;
  sourceProject: SeedBundleSourceProject;
  resources: SeedResource[];
}

const ajv = new Ajv({ allErrors: true, strict: false });
(ajvFormats as unknown as (ajv: Ajv, opts?: FormatsPluginOptions) => Ajv)(ajv);
const validateCompiled = ajv.compile(bundleSchema);

export function validateBundle(bundle: unknown): { valid: boolean; errors: string[] } {
  const valid = validateCompiled(bundle);
  if (valid) {
    return { valid: true, errors: [] };
  }

  const errors = (validateCompiled.errors ?? []).map((err: { instancePath?: string; message?: string }) => {
    const loc = err.instancePath || "/";
    return `${loc} ${err.message ?? "invalid"}`;
  });

  return { valid: false, errors };
}

export async function loadBundle(bundlePath: string): Promise<SeedBundle> {
  const raw = await readFile(bundlePath, "utf8");
  const parsed = JSON.parse(raw) as unknown;
  const validation = validateBundle(parsed);
  if (!validation.valid) {
    throw new Error(`Bundle validation failed:\n${validation.errors.join("\n")}`);
  }
  return parsed as SeedBundle;
}

export async function saveBundle(bundlePath: string, bundle: SeedBundle): Promise<void> {
  const validation = validateBundle(bundle);
  if (!validation.valid) {
    throw new Error(`Cannot write invalid bundle:\n${validation.errors.join("\n")}`);
  }

  const out = JSON.stringify(bundle, null, 2);
  await writeFile(bundlePath, `${out}\n`, "utf8");
}

export function buildBundle(args: {
  sourceProjectInput: string;
  sourceProject: BraintrustProject;
  monitorViews: MonitorView[];
  traceCustomViews: TraceCustomView[];
  monitorMode: MonitorExportMode;
}): SeedBundle {
  const { sourceProjectInput, sourceProject, monitorViews, traceCustomViews, monitorMode } = args;

  const monitorViewResources: MonitorCustomViewResource[] = [];
  const monitorChartResources: MonitorChartResource[] = [];

  for (const view of monitorViews) {
    const charts = flattenChartsForView(view);
    if (monitorMode === "full") {
      monitorViewResources.push(monitorViewToResource(view, view.name));
      monitorChartResources.push(...charts.map((chart) => monitorChartToResource(chart)));
      continue;
    }

    const customCharts = charts.filter((chart) => chart.kind === "custom");
    if (customCharts.length === 0) {
      continue;
    }

    const seededViewName = toSeededCustomViewName(view.name);
    monitorViewResources.push(monitorViewToResource(view, seededViewName));
    monitorChartResources.push(
      ...customCharts.map((chart, index) =>
        monitorChartToResource(chart, { parentViewName: seededViewName, index }),
      ),
    );
  }

  const traceCustomViewResources: TraceCustomViewResource[] = traceCustomViews.map((view) => ({
    resourceType: "traceCustomView",
    identity: {
      slug: view.slug,
    },
    name: view.name,
    slug: view.slug,
    description: view.description ?? null,
    tags: view.tags ?? null,
    function_data: view.function_data,
  }));

  const bundle: SeedBundle = {
    bundleVersion: CURRENT_BUNDLE_VERSION,
    generatedAt: new Date().toISOString(),
    sourceProject: {
      input: sourceProjectInput,
      id: sourceProject.id,
      name: sourceProject.name,
      orgId: sourceProject.org_id,
    },
    resources: [
      ...monitorViewResources,
      ...monitorChartResources,
      ...traceCustomViewResources,
    ],
  };

  return parameterizeExportedBundle(bundle);
}

export function parameterizeExportedBundle(bundle: SeedBundle): SeedBundle {
  const sourceProjectId = bundle.sourceProject.id;
  const sourceProjectName = bundle.sourceProject.name;

  const transformedResources = bundle.resources.map((resource) => {
    return deepReplace(resource, (value) => {
      if (typeof value !== "string") return value;
      if (value === sourceProjectId) return "${project}";
      if (value === sourceProjectName) return "${projectName}";
      return value;
    }) as SeedResource;
  });

  return {
    ...bundle,
    resources: transformedResources,
  };
}

export function getBundleSchemaPath(): string {
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), "../schema/bundle.schema.json");
}

function monitorViewToResource(
  view: MonitorView,
  viewName: string,
): MonitorCustomViewResource {
  return {
    resourceType: "monitorCustomView",
    identity: {
      name: viewName,
    },
    name: viewName,
    options: view.options,
    viewData: {
      search: view.view_data?.search,
    },
  };
}

function monitorChartToResource(
  chart: MonitorChart,
  overrides?: { parentViewName?: string; index?: number },
): MonitorChartResource {
  const parentViewName = overrides?.parentViewName ?? chart.viewName;
  const index = overrides?.index ?? chart.index;
  return {
    resourceType: "monitorChart",
    identity: {
      parentViewName,
      key: chart.identityKey,
    },
    parentViewName,
    index,
    kind: chart.kind,
    ...(chart.presetId ? { presetId: chart.presetId } : {}),
    ...(chart.config ? { config: chart.config } : {}),
  };
}

export function toSeededCustomViewName(sourceViewName: string): string {
  return `${sourceViewName}${CUSTOM_ONLY_VIEW_SUFFIX}`;
}

function deepReplace(value: unknown, map: (v: unknown) => unknown): unknown {
  const mapped = map(value);
  if (mapped !== value) return mapped;

  if (Array.isArray(value)) {
    return value.map((item) => deepReplace(item, map));
  }

  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deepReplace(v, map);
    }
    return out;
  }

  return value;
}
