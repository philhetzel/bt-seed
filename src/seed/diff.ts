import { flattenChartsForView, type MonitorChart } from "../api/monitorCharts.js";
import type { MonitorView } from "../api/monitorViews.js";
import type { TraceCustomView } from "../api/traceCustomViews.js";
import type {
  SeedResource,
  MonitorChartResource,
  MonitorCustomViewResource,
  TraceCustomViewResource,
} from "./bundle.js";

export type DiffActionKind = "create" | "update" | "skip";

export interface DiffAction {
  action: DiffActionKind;
  resourceType: SeedResource["resourceType"];
  identity: string;
  changedFields: string[];
}

export interface DestinationState {
  monitorViews: MonitorView[];
  traceCustomViews: TraceCustomView[];
}

export function diffResources(resources: SeedResource[], destination: DestinationState): DiffAction[] {
  const monitorViewByName = new Map(destination.monitorViews.map((v) => [v.name, v]));
  const destinationCharts = destination.monitorViews.flatMap((v) => flattenChartsForView(v));
  const chartByIdentity = new Map(
    destinationCharts.map((chart) => [`${chart.viewName}::${chart.identityKey}`, chart]),
  );
  const traceBySlug = new Map(destination.traceCustomViews.map((v) => [v.slug, v]));

  return resources.map((resource) => {
    switch (resource.resourceType) {
      case "monitorCustomView": {
        const existing = monitorViewByName.get(resource.identity.name);
        return diffMonitorView(resource, existing);
      }
      case "monitorChart": {
        const key = `${resource.identity.parentViewName}::${resource.identity.key}`;
        const existing = chartByIdentity.get(key);
        return diffMonitorChart(resource, existing);
      }
      case "traceCustomView": {
        const existing = traceBySlug.get(resource.identity.slug);
        return diffTraceCustomView(resource, existing);
      }
      default: {
        return neverResource(resource);
      }
    }
  });
}

export function summarizeActions(actions: DiffAction[]): Record<DiffActionKind, number> {
  return actions.reduce(
    (acc, action) => {
      acc[action.action] += 1;
      return acc;
    },
    { create: 0, update: 0, skip: 0 },
  );
}

function diffMonitorView(
  desired: MonitorCustomViewResource,
  existing: MonitorView | undefined,
): DiffAction {
  const identity = `monitorCustomView:${desired.identity.name}`;
  if (!existing) {
    return {
      action: "create",
      resourceType: "monitorCustomView",
      identity,
      changedFields: ["resource"],
    };
  }

  const desiredComparable = {
    name: desired.name,
    options: desired.options,
    viewData: { search: desired.viewData.search },
  };
  const existingComparable = {
    name: existing.name,
    options: existing.options,
    viewData: { search: existing.view_data?.search },
  };

  const changedFields = diffTopLevelFields(existingComparable, desiredComparable);
  return {
    action: changedFields.length > 0 ? "update" : "skip",
    resourceType: "monitorCustomView",
    identity,
    changedFields,
  };
}

function diffMonitorChart(
  desired: MonitorChartResource,
  existing: MonitorChart | undefined,
): DiffAction {
  const identity = `monitorChart:${desired.identity.parentViewName}:${desired.identity.key}`;
  if (!existing) {
    return {
      action: "create",
      resourceType: "monitorChart",
      identity,
      changedFields: ["resource"],
    };
  }

  const desiredComparable = {
    kind: desired.kind,
    presetId: desired.presetId,
    config: desired.config,
    index: desired.index,
  };
  const existingComparable = {
    kind: existing.kind,
    presetId: existing.presetId,
    config: existing.config,
    index: existing.index,
  };

  const changedFields = diffTopLevelFields(existingComparable, desiredComparable);
  return {
    action: changedFields.length > 0 ? "update" : "skip",
    resourceType: "monitorChart",
    identity,
    changedFields,
  };
}

function diffTraceCustomView(
  desired: TraceCustomViewResource,
  existing: TraceCustomView | undefined,
): DiffAction {
  const identity = `traceCustomView:${desired.identity.slug}`;
  if (!existing) {
    return {
      action: "create",
      resourceType: "traceCustomView",
      identity,
      changedFields: ["resource"],
    };
  }

  const desiredComparable = {
    name: desired.name,
    description: desired.description ?? null,
    tags: desired.tags ?? null,
    function_data: desired.function_data,
  };
  const existingComparable = {
    name: existing.name,
    description: existing.description ?? null,
    tags: existing.tags ?? null,
    function_data: existing.function_data,
  };

  const changedFields = diffTopLevelFields(existingComparable, desiredComparable);
  return {
    action: changedFields.length > 0 ? "update" : "skip",
    resourceType: "traceCustomView",
    identity,
    changedFields,
  };
}

function diffTopLevelFields(
  current: Record<string, unknown>,
  desired: Record<string, unknown>,
): string[] {
  const keys = new Set<string>([...Object.keys(current), ...Object.keys(desired)]);
  const changed: string[] = [];

  for (const key of keys) {
    if (!deepEqual(current[key], desired[key])) {
      changed.push(key);
    }
  }

  return changed;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(input: unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(sortKeys);
  }
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      out[key] = sortKeys(record[key]);
    }
    return out;
  }
  return input;
}

function neverResource(resource: never): never {
  throw new Error(`Unsupported resource type: ${JSON.stringify(resource)}`);
}
