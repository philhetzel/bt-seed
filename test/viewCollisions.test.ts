import { describe, expect, it } from "vitest";

import type { MonitorViewsApi } from "../src/api/monitorViews.js";
import type { SeedResource } from "../src/seed/bundle.js";
import { resolveMonitorViewCollisions } from "../src/seed/viewCollisions.js";

function mockViewsApi(projectId: string): MonitorViewsApi {
  return {
    listAllForOrg: async () => [
      {
        id: "v-1",
        object_type: "org_project",
        object_id: "org-1",
        view_type: "monitor",
        name: "Ops",
        options: {
          viewType: "monitor",
          options: {
            projectId,
            type: "project",
          },
        },
      },
    ],
  } as unknown as MonitorViewsApi;
}

describe("view collisions", () => {
  const baseResources: SeedResource[] = [
    {
      resourceType: "monitorCustomView",
      identity: { name: "Ops" },
      name: "Ops",
      options: {
        viewType: "monitor",
        options: { projectId: "${project}", type: "project" },
      },
      viewData: {},
    },
    {
      resourceType: "monitorChart",
      identity: { parentViewName: "Ops", key: "custom:latency:1" },
      parentViewName: "Ops",
      index: 0,
      kind: "custom",
      config: { title: "Latency", definition: { metric: "latency" } },
    },
  ];

  it("fails by default on cross-project name collisions", async () => {
    await expect(
      resolveMonitorViewCollisions(baseResources, {
        mode: "fail",
        destination: { id: "dest-project", name: "dest", org_id: "org-1" },
        monitorViewsApi: mockViewsApi("source-project"),
      }),
    ).rejects.toThrow(/collision/i);
  });

  it("renames colliding views and parent view references in suffix mode", async () => {
    const out = await resolveMonitorViewCollisions(baseResources, {
      mode: "suffix",
      suffix: "_seed_test_2",
      destination: { id: "dest-project", name: "dest", org_id: "org-1" },
      monitorViewsApi: mockViewsApi("source-project"),
    });

    expect(out).toMatchObject([
      {
        resourceType: "monitorCustomView",
        name: "Ops_seed_test_2",
        identity: { name: "Ops_seed_test_2" },
      },
      {
        resourceType: "monitorChart",
        parentViewName: "Ops_seed_test_2",
        identity: { parentViewName: "Ops_seed_test_2" },
      },
    ]);
  });

  it("does not rename when matching view belongs to destination project", async () => {
    const out = await resolveMonitorViewCollisions(baseResources, {
      mode: "fail",
      destination: { id: "dest-project", name: "dest", org_id: "org-1" },
      monitorViewsApi: mockViewsApi("dest-project"),
    });

    expect(out).toEqual(baseResources);
  });
});
