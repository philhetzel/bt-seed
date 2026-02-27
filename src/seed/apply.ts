import type { BraintrustProject } from "../api/client.js";
import { MonitorChartsApi } from "../api/monitorCharts.js";
import {
  MonitorViewsApi,
  type MonitorView,
  type MonitorViewOptions,
} from "../api/monitorViews.js";
import { TraceCustomViewsApi, type TraceCustomView } from "../api/traceCustomViews.js";
import {
  diffResources,
  type DestinationState,
  type DiffAction,
  summarizeActions,
} from "./diff.js";
import type {
  MonitorChartResource,
  MonitorCustomViewResource,
  SeedResource,
  TraceCustomViewResource,
} from "./bundle.js";

export interface ApplyOptions {
  project: BraintrustProject;
  resources: SeedResource[];
  monitorViewsApi: MonitorViewsApi;
  monitorChartsApi: MonitorChartsApi;
  traceCustomViewsApi: TraceCustomViewsApi;
  dryRun?: boolean;
}

export interface ApplyResult {
  actions: DiffAction[];
  summary: ReturnType<typeof summarizeActions>;
}

export async function computeDestinationState(
  project: BraintrustProject,
  monitorViewsApi: MonitorViewsApi,
  traceCustomViewsApi: TraceCustomViewsApi,
): Promise<DestinationState> {
  const [monitorViews, traceCustomViews] = await Promise.all([
    monitorViewsApi.list(project.id, project.org_id),
    traceCustomViewsApi.list(project.id),
  ]);

  return { monitorViews, traceCustomViews };
}

export async function applySeed(options: ApplyOptions): Promise<ApplyResult> {
  const destination = await computeDestinationState(
    options.project,
    options.monitorViewsApi,
    options.traceCustomViewsApi,
  );

  const actions = diffResources(options.resources, destination);
  const summary = summarizeActions(actions);

  if (options.dryRun) {
    return { actions, summary };
  }

  const monitorViewMap = new Map(destination.monitorViews.map((view) => [view.name, view]));
  const traceViewMap = new Map(destination.traceCustomViews.map((view) => [view.slug, view]));

  await applyMonitorViews(options, actions, monitorViewMap);
  await applyMonitorCharts(options, actions);
  await applyTraceCustomViews(options, actions, traceViewMap);

  return { actions, summary };
}

async function applyMonitorViews(
  options: ApplyOptions,
  actions: DiffAction[],
  monitorViewMap: Map<string, MonitorView>,
): Promise<void> {
  for (const resource of options.resources) {
    if (resource.resourceType !== "monitorCustomView") continue;

    const action = actions.find(
      (a) =>
        a.resourceType === "monitorCustomView" &&
        a.identity === `monitorCustomView:${resource.identity.name}`,
    );
    if (!action || action.action === "skip") continue;

    if (action.action === "create") {
      const created = await options.monitorViewsApi.create(
        options.project.id,
        options.project.org_id,
        {
          name: resource.name,
          options: resource.options as MonitorViewOptions,
          view_data: {
            search: resource.viewData.search,
          },
        },
      );
      monitorViewMap.set(created.name, created);
      continue;
    }

    const existing = monitorViewMap.get(resource.identity.name);
    if (!existing) {
      throw new Error(`Expected existing monitor view '${resource.identity.name}' during update`);
    }

    const updated = await options.monitorViewsApi.update(
      existing.id,
      options.project.id,
      options.project.org_id,
      {
        name: resource.name,
        options: resource.options as MonitorViewOptions,
        view_data: {
          ...(existing.view_data ?? {}),
          search: resource.viewData.search,
        },
      },
    );
    monitorViewMap.set(updated.name, updated);
  }
}

async function applyMonitorCharts(options: ApplyOptions, actions: DiffAction[]): Promise<void> {
  for (const resource of options.resources) {
    if (resource.resourceType !== "monitorChart") continue;

    const identity = `monitorChart:${resource.identity.parentViewName}:${resource.identity.key}`;
    const action = actions.find((a) => a.resourceType === "monitorChart" && a.identity === identity);
    if (!action || action.action === "skip") continue;

    const input = {
      parentViewName: resource.parentViewName,
      identityKey: resource.identity.key,
      index: resource.index,
      kind: resource.kind,
      ...(resource.presetId ? { presetId: resource.presetId } : {}),
      ...(resource.config ? { config: resource.config } : {}),
    };

    if (action.action === "create") {
      await options.monitorChartsApi.create(options.project.id, options.project.org_id, input);
    } else {
      await options.monitorChartsApi.update(options.project.id, options.project.org_id, input);
    }
  }
}

async function applyTraceCustomViews(
  options: ApplyOptions,
  actions: DiffAction[],
  traceViewMap: Map<string, TraceCustomView>,
): Promise<void> {
  for (const resource of options.resources) {
    if (resource.resourceType !== "traceCustomView") continue;

    const identity = `traceCustomView:${resource.identity.slug}`;
    const action = actions.find((a) => a.resourceType === "traceCustomView" && a.identity === identity);
    if (!action || action.action === "skip") continue;

    if (action.action === "create") {
      const created = await options.traceCustomViewsApi.create({
        projectId: options.project.id,
        name: resource.name,
        slug: resource.slug,
        description: resource.description ?? null,
        tags: resource.tags ?? null,
        function_data: resource.function_data,
      });
      traceViewMap.set(created.slug, created);
      continue;
    }

    const existing = traceViewMap.get(resource.identity.slug);
    if (!existing) {
      throw new Error(`Expected existing trace custom view '${resource.identity.slug}' during update`);
    }

    const updated = await options.traceCustomViewsApi.update(existing.id, {
      name: resource.name,
      description: resource.description ?? null,
      tags: resource.tags ?? null,
      function_data: resource.function_data,
    });
    traceViewMap.set(updated.slug, updated);
  }
}

export function formatActionsTable(actions: DiffAction[]): string {
  if (actions.length === 0) {
    return "No resources.";
  }

  const rows = actions.map((action) => [
    action.action.toUpperCase(),
    action.resourceType,
    action.identity,
    action.changedFields.join(", "),
  ]);

  const headers = ["ACTION", "TYPE", "IDENTITY", "CHANGES"];
  const widths = headers.map((h, idx) =>
    Math.max(
      h.length,
      ...rows.map((r) => r[idx]?.length ?? 0),
    ),
  );

  const formatRow = (cols: string[]) =>
    cols
      .map((col, idx) => col.padEnd(widths[idx] ?? 0))
      .join("  ")
      .trimEnd();

  const lines = [formatRow(headers), formatRow(widths.map((w) => "-".repeat(w)))];
  rows.forEach((row) => lines.push(formatRow(row)));
  return lines.join("\n");
}

export function toResourceTypeActions<T extends SeedResource["resourceType"]>(
  resources: SeedResource[],
  type: T,
): Extract<SeedResource, { resourceType: T }>[] {
  return resources.filter((r): r is Extract<SeedResource, { resourceType: T }> => r.resourceType === type);
}

export function castMonitorChart(resource: SeedResource): MonitorChartResource {
  if (resource.resourceType !== "monitorChart") {
    throw new Error("Resource is not monitorChart");
  }
  return resource;
}

export function castTraceCustomView(resource: SeedResource): TraceCustomViewResource {
  if (resource.resourceType !== "traceCustomView") {
    throw new Error("Resource is not traceCustomView");
  }
  return resource;
}
