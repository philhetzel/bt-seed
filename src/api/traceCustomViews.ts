import { ApiClient } from "./client.js";

export interface TraceCustomView {
  id: string;
  _xact_id: string;
  project_id: string;
  name: string;
  slug: string;
  description?: string | null;
  tags?: string[] | null;
  function_type: "custom_view";
  function_data: unknown;
}

export interface CreateTraceCustomViewInput {
  projectId: string;
  name: string;
  slug: string;
  description?: string | null;
  tags?: string[] | null;
  function_data: unknown;
}

export interface UpdateTraceCustomViewInput {
  name?: string;
  description?: string | null;
  tags?: string[] | null;
  function_data?: unknown;
}

export class TraceCustomViewsApi {
  constructor(private readonly client: ApiClient) {}

  async list(projectId: string): Promise<TraceCustomView[]> {
    const response = await this.client.request<{ objects: TraceCustomView[] }>("GET", "/v1/function", {
      query: {
        project_id: projectId,
        limit: 1000,
      },
    });

    return response.objects.filter((f) => f.function_type === "custom_view");
  }

  async create(input: CreateTraceCustomViewInput): Promise<TraceCustomView> {
    const payload: Record<string, unknown> = {
      project_id: input.projectId,
      name: input.name,
      slug: input.slug,
      function_type: "custom_view",
      function_data: input.function_data,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
    };

    return await this.client.request<TraceCustomView>("POST", "/v1/function", {
      body: payload,
    });
  }

  async update(functionId: string, input: UpdateTraceCustomViewInput): Promise<TraceCustomView> {
    const payload: Record<string, unknown> = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.function_data !== undefined ? { function_data: input.function_data } : {}),
    };

    return await this.client.request<TraceCustomView>(
      "PATCH",
      `/v1/function/${encodeURIComponent(functionId)}`,
      {
        body: payload,
      },
    );
  }
}
