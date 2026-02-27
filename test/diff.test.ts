import { describe, expect, it } from "vitest";
import { diffResources, summarizeActions } from "../src/seed/diff.js";
import type { SeedResource } from "../src/seed/bundle.js";
import type { DestinationState } from "../src/seed/diff.js";

describe("diff", () => {
  it("classifies create, update, and skip", () => {
    const resources: SeedResource[] = [
      {
        resourceType: "monitorCustomView",
        identity: { name: "Ops view" },
        name: "Ops view",
        options: {
          viewType: "monitor",
          options: {
            projectId: "dest-project",
            type: "project",
          },
        },
        viewData: {
          search: { filter: ["env='prod'"] },
        },
      },
      {
        resourceType: "monitorChart",
        identity: {
          parentViewName: "Ops view",
          key: "custom:latency:1",
        },
        parentViewName: "Ops view",
        index: 0,
        kind: "custom",
        config: {
          title: "Latency",
          definition: { metric: "latency" },
        },
      },
      {
        resourceType: "traceCustomView",
        identity: { slug: "trace-overview" },
        name: "Trace Overview",
        slug: "trace-overview",
        function_data: {
          type: "code",
          data: {
            type: "inline",
            runtime_context: { runtime: "browser", version: "latest" },
            code: "module.exports = () => null;",
          },
        },
      },
    ];

    const destination: DestinationState = {
      monitorViews: [
        {
          id: "view-1",
          object_type: "org_project",
          object_id: "org-1",
          view_type: "monitor",
          name: "Ops view",
          options: {
            viewType: "monitor",
            options: {
              projectId: "dest-project",
              type: "project",
            },
          },
          view_data: {
            search: { filter: ["env='staging'"] },
            custom_charts: {
              version: "0.0.0",
              layout: {
                type: "linear",
                order: ["chart-1"],
              },
              charts: {
                "chart-1": {
                  title: "Latency",
                  definition: { metric: "latency-old" },
                },
              },
            },
          },
        },
      ],
      traceCustomViews: [
        {
          id: "fn-1",
          _xact_id: "100",
          project_id: "dest-project",
          name: "Trace Overview",
          slug: "trace-overview",
          function_type: "custom_view",
          function_data: {
            type: "code",
            data: {
              type: "inline",
              runtime_context: { runtime: "browser", version: "latest" },
              code: "module.exports = () => null;",
            },
          },
        },
      ],
    };

    const actions = diffResources(resources, destination);

    expect(actions).toEqual([
      {
        action: "update",
        resourceType: "monitorCustomView",
        identity: "monitorCustomView:Ops view",
        changedFields: ["viewData"],
      },
      {
        action: "update",
        resourceType: "monitorChart",
        identity: "monitorChart:Ops view:custom:latency:1",
        changedFields: ["config"],
      },
      {
        action: "skip",
        resourceType: "traceCustomView",
        identity: "traceCustomView:trace-overview",
        changedFields: [],
      },
    ]);

    expect(summarizeActions(actions)).toEqual({ create: 0, update: 2, skip: 1 });
  });

  it("marks missing resources as create", () => {
    const resources: SeedResource[] = [
      {
        resourceType: "traceCustomView",
        identity: { slug: "new-view" },
        name: "New",
        slug: "new-view",
        function_data: { type: "code", data: { type: "inline", code: "", runtime_context: { runtime: "browser", version: "latest" } } },
      },
    ];

    const actions = diffResources(resources, {
      monitorViews: [],
      traceCustomViews: [],
    });

    expect(actions[0]).toMatchObject({ action: "create" });
  });
});
