import { describe, expect, it } from "vitest";
import { buildBundle, toSeededCustomViewName } from "../src/seed/bundle.js";

describe("bundle export monitor modes", () => {
  const sourceProject = {
    id: "project-src",
    name: "source-project",
    org_id: "org-1",
  };

  const monitorViews = [
    {
      id: "view-1",
      object_type: "org_project" as const,
      object_id: "org-1",
      view_type: "monitor" as const,
      name: "Ops",
      options: {
        viewType: "monitor" as const,
        options: {
          projectId: "project-src",
          type: "project" as const,
        },
      },
      view_data: {
        search: { filter: "x" },
        custom_charts: {
          version: "0.0.0",
          layout: {
            type: "linear",
            order: ["preset-card-latency-1", "chart-custom-1"],
          },
          charts: {
            "chart-custom-1": {
              title: "Latency by agent",
              definition: { metric: "latency" },
            },
          },
        },
      },
    },
  ];

  it("custom-only exports only custom charts into dedicated seeded views", () => {
    const bundle = buildBundle({
      sourceProjectInput: sourceProject.id,
      sourceProject,
      monitorViews,
      traceCustomViews: [],
      monitorMode: "custom-only",
    });

    const seededName = toSeededCustomViewName("Ops");
    const monitorViewsOut = bundle.resources.filter((r) => r.resourceType === "monitorCustomView");
    const monitorChartsOut = bundle.resources.filter((r) => r.resourceType === "monitorChart");

    expect(monitorViewsOut).toHaveLength(1);
    expect(monitorViewsOut[0]).toMatchObject({
      resourceType: "monitorCustomView",
      name: seededName,
      identity: { name: seededName },
    });

    expect(monitorChartsOut).toHaveLength(1);
    expect(monitorChartsOut[0]).toMatchObject({
      resourceType: "monitorChart",
      kind: "custom",
      parentViewName: seededName,
      identity: { parentViewName: seededName },
      config: { title: "Latency by agent" },
    });
  });

  it("full exports preset/default charts with original view name", () => {
    const bundle = buildBundle({
      sourceProjectInput: sourceProject.id,
      sourceProject,
      monitorViews,
      traceCustomViews: [],
      monitorMode: "full",
    });

    const monitorChartsOut = bundle.resources.filter((r) => r.resourceType === "monitorChart");
    const kinds = monitorChartsOut.map((r) => r.kind).sort();

    expect(kinds).toEqual(["custom", "preset"]);
    expect(monitorChartsOut.every((r) => r.parentViewName === "Ops")).toBe(true);
  });
});
