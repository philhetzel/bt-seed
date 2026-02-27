import { ApiClient } from "./client.js";

export type MonitorRowType = "project" | "experiment";

export interface MonitorViewOptionsPayload {
  spanType?: "range" | "frame" | null;
  rangeValue?: string | null;
  frameStart?: string | null;
  frameEnd?: string | null;
  tzUTC?: boolean | null;
  chartVisibility?: Record<string, boolean> | null;
  projectId?: string | null;
  type?: MonitorRowType | null;
  groupBy?: string | null;
  [key: string]: unknown;
}

export interface MonitorViewOptions {
  viewType: "monitor";
  options: MonitorViewOptionsPayload;
  freezeColumns?: boolean | null;
}

export interface MonitorViewData {
  search?: unknown;
  custom_charts?: unknown;
}

export interface MonitorView {
  id: string;
  object_type: "org_project";
  object_id: string;
  view_type: "monitor";
  name: string;
  view_data?: MonitorViewData;
  options?: MonitorViewOptions;
}

export interface CreateMonitorViewInput {
  name: string;
  view_data?: MonitorViewData;
  options?: MonitorViewOptions;
}

export interface UpdateMonitorViewInput {
  name?: string;
  view_data?: MonitorViewData;
  options?: MonitorViewOptions;
}

export class MonitorViewsApi {
  constructor(private readonly client: ApiClient) {}

  async list(projectId: string, orgId: string): Promise<MonitorView[]> {
    const response = await this.client.request<{ objects: MonitorView[] }>("GET", "/v1/view", {
      query: {
        object_type: "org_project",
        object_id: orgId,
        view_type: "monitor",
        limit: 1000,
      },
    });

    return response.objects
      .filter((view) => isMonitorView(view))
      .filter((view) => view.options?.options?.projectId === projectId);
  }

  async listAllForOrg(orgId: string): Promise<MonitorView[]> {
    const response = await this.client.request<{ objects: MonitorView[] }>("GET", "/v1/view", {
      query: {
        object_type: "org_project",
        object_id: orgId,
        view_type: "monitor",
        limit: 1000,
      },
    });

    return response.objects.filter((view) => isMonitorView(view));
  }

  async create(projectId: string, orgId: string, input: CreateMonitorViewInput): Promise<MonitorView> {
    const payload: Record<string, unknown> = {
      object_type: "org_project",
      object_id: orgId,
      view_type: "monitor",
      name: input.name,
      view_data: input.view_data ?? {},
      options: ensureMonitorOptions(projectId, input.options),
    };

    return await this.client.request<MonitorView>("POST", "/v1/view", {
      body: payload,
    });
  }

  async update(
    viewId: string,
    projectId: string,
    orgId: string,
    input: UpdateMonitorViewInput,
  ): Promise<MonitorView> {
    const payload: Record<string, unknown> = {
      object_type: "org_project",
      object_id: orgId,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.view_data !== undefined ? { view_data: input.view_data } : {}),
      ...(input.options !== undefined
        ? { options: ensureMonitorOptions(projectId, input.options) }
        : {}),
    };

    return await this.client.request<MonitorView>("PATCH", `/v1/view/${encodeURIComponent(viewId)}`, {
      body: payload,
    });
  }
}

export function isMonitorView(view: { view_type?: string; options?: unknown }): view is MonitorView {
  if (view.view_type !== "monitor") return false;
  if (!view.options || typeof view.options !== "object") return false;
  const optionsRecord = view.options as Record<string, unknown>;
  return optionsRecord.viewType === "monitor";
}

function ensureMonitorOptions(projectId: string, options: MonitorViewOptions | undefined): MonitorViewOptions {
  const base: MonitorViewOptions = {
    viewType: "monitor",
    options: {
      projectId,
      type: "project",
    },
  };

  if (!options) return base;

  return {
    viewType: "monitor",
    ...(options.freezeColumns !== undefined
      ? {
          freezeColumns: options.freezeColumns,
        }
      : {}),
    options: {
      ...options.options,
      projectId,
      type: options.options.type ?? "project",
    },
  };
}
