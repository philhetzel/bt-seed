import type { MonitorViewsApi } from "../api/monitorViews.js";
import type { SeedResource } from "./bundle.js";

export type ViewCollisionMode = "fail" | "suffix";

export interface ResolveViewCollisionsOptions {
  mode: ViewCollisionMode;
  suffix?: string;
  destination: { id: string; name: string; org_id: string };
  monitorViewsApi: MonitorViewsApi;
}

export async function resolveMonitorViewCollisions(
  resources: SeedResource[],
  opts: ResolveViewCollisionsOptions,
): Promise<SeedResource[]> {
  const desiredNames = new Set(
    resources
      .filter((resource): resource is Extract<SeedResource, { resourceType: "monitorCustomView" }> =>
        resource.resourceType === "monitorCustomView")
      .map((resource) => resource.name),
  );
  if (desiredNames.size === 0) {
    return resources;
  }

  const orgViews = await opts.monitorViewsApi.listAllForOrg(opts.destination.org_id);
  const collidingNames = new Set(
    orgViews
      .filter((view) => desiredNames.has(view.name))
      .filter((view) => view.options?.options?.projectId !== opts.destination.id)
      .map((view) => view.name),
  );

  if (collidingNames.size === 0) {
    return resources;
  }

  if (opts.mode === "fail") {
    const names = [...collidingNames].sort().join(", ");
    throw new Error(
      `Monitor view name collision(s) for destination '${opts.destination.name}' (${opts.destination.id}): ${names}. ` +
        "Use --monitor-mode custom-only, or --on-view-collision suffix --view-name-suffix <suffix>.",
    );
  }

  const suffix = opts.suffix?.trim() ?? "";
  if (!suffix) {
    throw new Error("When --on-view-collision is 'suffix', --view-name-suffix is required.");
  }

  const renameMap = new Map<string, string>();
  for (const name of collidingNames) {
    renameMap.set(name, `${name}${suffix}`);
  }

  return resources.map((resource) => {
    if (resource.resourceType === "monitorCustomView") {
      const nextName = renameMap.get(resource.name);
      if (!nextName) return resource;
      return {
        ...resource,
        name: nextName,
        identity: {
          ...resource.identity,
          name: nextName,
        },
      };
    }

    if (resource.resourceType === "monitorChart") {
      const nextParent = renameMap.get(resource.parentViewName);
      if (!nextParent) return resource;
      return {
        ...resource,
        parentViewName: nextParent,
        identity: {
          ...resource.identity,
          parentViewName: nextParent,
        },
      };
    }

    return resource;
  });
}
