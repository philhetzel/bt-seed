import { createHash } from "node:crypto";
import {
  MonitorViewsApi,
  type MonitorView,
  type MonitorViewData,
} from "./monitorViews.js";

export interface ChartConfig {
  title: string;
  definition: unknown;
  version?: string;
}

export interface MonitorChart {
  identityKey: string;
  viewId: string;
  viewName: string;
  chartId: string;
  index: number;
  kind: "custom" | "preset";
  presetId?: string;
  config?: ChartConfig;
}

export interface CreateMonitorChartInput {
  parentViewName: string;
  identityKey: string;
  index?: number;
  kind: "custom" | "preset";
  presetId?: string;
  config?: ChartConfig;
}

export interface UpdateMonitorChartInput extends CreateMonitorChartInput {}

interface CustomChartsDoc {
  layout?: {
    type: "linear";
    order: string[];
  };
  charts?: Record<string, ChartConfig>;
  version?: string;
}

export class MonitorChartsApi {
  constructor(private readonly viewsApi: MonitorViewsApi) {}

  async list(projectId: string, orgId: string): Promise<MonitorChart[]> {
    const views = await this.viewsApi.list(projectId, orgId);
    return views.flatMap((view) => flattenChartsForView(view));
  }

  async create(projectId: string, orgId: string, input: CreateMonitorChartInput): Promise<MonitorChart> {
    const view = await this.findViewOrThrow(projectId, orgId, input.parentViewName);
    return await this.applyChartMutation(projectId, orgId, view, input, false);
  }

  async update(projectId: string, orgId: string, input: UpdateMonitorChartInput): Promise<MonitorChart> {
    const view = await this.findViewOrThrow(projectId, orgId, input.parentViewName);
    return await this.applyChartMutation(projectId, orgId, view, input, true);
  }

  private async findViewOrThrow(projectId: string, orgId: string, viewName: string): Promise<MonitorView> {
    const views = await this.viewsApi.list(projectId, orgId);
    const found = views.find((v) => v.name === viewName);
    if (!found) {
      throw new Error(`Monitor view '${viewName}' not found for destination project`);
    }
    return found;
  }

  private async applyChartMutation(
    projectId: string,
    orgId: string,
    view: MonitorView,
    input: CreateMonitorChartInput,
    requireExisting: boolean,
  ): Promise<MonitorChart> {
    const chartsDoc = parseChartsDoc(view.view_data);
    const flattened = flattenChartsForView(view);
    const existing =
      flattened.find((chart) => chart.identityKey === input.identityKey) ??
      flattened.find((chart) => chart.config?.title === input.config?.title);

    if (requireExisting && !existing) {
      throw new Error(
        `Cannot update missing monitor chart '${input.identityKey}' in view '${input.parentViewName}'`,
      );
    }

    if (existing) {
      const chartId = existing.chartId;
      upsertChartIntoDoc(chartsDoc, chartId, input);
    } else {
      const chartId = generateChartId(input);
      upsertChartIntoDoc(chartsDoc, chartId, input, input.index);
    }

    const updatedView = await this.viewsApi.update(view.id, projectId, orgId, {
      view_data: {
        ...(view.view_data ?? {}),
        custom_charts: chartsDoc,
      },
    });

    const nextFlattened = flattenChartsForView(updatedView);
    const applied = nextFlattened.find((chart) => chart.identityKey === input.identityKey);
    if (!applied) {
      throw new Error(`Failed to locate chart '${input.identityKey}' after update`);
    }
    return applied;
  }
}

export function flattenChartsForView(view: MonitorView): MonitorChart[] {
  const chartsDoc = parseChartsDoc(view.view_data);
  const order = chartsDoc.layout?.order ?? [];
  const charts = chartsDoc.charts ?? {};

  const labelCounts = new Map<string, number>();
  const flattened: MonitorChart[] = [];

  order.forEach((chartId, index) => {
    const config = charts[chartId];
    const kind: "custom" | "preset" = config ? "custom" : "preset";
    const label = config?.title ?? extractPresetId(chartId);
    const count = (labelCounts.get(label) ?? 0) + 1;
    labelCounts.set(label, count);

    flattened.push({
      identityKey: makeChartIdentityKey(kind, label, count),
      viewId: view.id,
      viewName: view.name,
      chartId,
      index,
      kind,
      ...(kind === "preset" ? { presetId: extractPresetId(chartId) } : {}),
      ...(config ? { config } : {}),
    });
  });

  return flattened;
}

export function makeChartIdentityKey(kind: "custom" | "preset", label: string, ordinal: number): string {
  return `${kind}:${slugify(label)}:${ordinal}`;
}

function parseChartsDoc(viewData: MonitorViewData | undefined): CustomChartsDoc {
  const raw = viewData?.custom_charts;
  if (!raw || typeof raw !== "object") {
    return {
      layout: {
        type: "linear",
        order: [],
      },
      charts: {},
      version: "0.0.0",
    };
  }

  const asRecord = raw as Record<string, unknown>;
  const layoutRaw = asRecord.layout as Record<string, unknown> | undefined;
  const order = Array.isArray(layoutRaw?.order)
    ? layoutRaw?.order.filter((v): v is string => typeof v === "string")
    : [];
  const chartsRaw = asRecord.charts as Record<string, unknown> | undefined;

  const charts: Record<string, ChartConfig> = {};
  if (chartsRaw) {
    for (const [chartId, value] of Object.entries(chartsRaw)) {
      if (!value || typeof value !== "object") continue;
      const rec = value as Record<string, unknown>;
      if (typeof rec.title !== "string") continue;
      charts[chartId] = {
        title: rec.title,
        definition: rec.definition,
        ...(typeof rec.version === "string" ? { version: rec.version } : {}),
      };
    }
  }

  return {
    layout: {
      type: "linear",
      order,
    },
    charts,
    version: typeof asRecord.version === "string" ? asRecord.version : "0.0.0",
  };
}

function upsertChartIntoDoc(
  doc: CustomChartsDoc,
  chartId: string,
  input: CreateMonitorChartInput,
  index?: number,
): void {
  if (!doc.layout) {
    doc.layout = { type: "linear", order: [] };
  }
  if (!doc.charts) {
    doc.charts = {};
  }

  const existingOrder = doc.layout.order.filter((id) => id !== chartId);
  const targetIndex = clampIndex(index ?? existingOrder.length, existingOrder.length);
  existingOrder.splice(targetIndex, 0, chartId);
  doc.layout.order = existingOrder;

  if (input.kind === "custom") {
    if (!input.config) {
      throw new Error(`Custom chart '${input.identityKey}' is missing config`);
    }
    doc.charts[chartId] = input.config;
  } else {
    delete doc.charts[chartId];
  }
}

function clampIndex(index: number, max: number): number {
  if (!Number.isFinite(index)) return max;
  if (index < 0) return 0;
  if (index > max) return max;
  return Math.floor(index);
}

function generateChartId(input: CreateMonitorChartInput): string {
  if (input.kind === "preset") {
    const base = input.presetId ?? "preset";
    return `${base}-${shortHash(input.identityKey)}`;
  }
  return `seed-${shortHash(input.identityKey)}`;
}

function shortHash(input: string): string {
  return createHash("sha256").update(input).digest("hex").slice(0, 12);
}

function extractPresetId(chartId: string): string {
  const firstDash = chartId.indexOf("-");
  return firstDash > 0 ? chartId.slice(0, firstDash) : chartId;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}
