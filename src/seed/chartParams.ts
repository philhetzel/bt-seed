import type { MonitorChartResource, SeedResource } from "./bundle.js";
import { renderTemplate } from "./template.js";

export interface ChartsParamConfig {
  agents?: string[];
  agentMap?: Record<string, string>;
}

export function parseChartsParamConfig(input: unknown): ChartsParamConfig {
  if (input === undefined) {
    return {};
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("params.charts must be an object");
  }

  const doc = input as Record<string, unknown>;
  const parsed: ChartsParamConfig = {};

  if (doc.agents !== undefined) {
    if (!Array.isArray(doc.agents)) {
      throw new Error("params.charts.agents must be an array of strings");
    }
    const agents = doc.agents.map((value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw new Error("params.charts.agents must contain only non-empty strings");
      }
      return value;
    });
    parsed.agents = [...new Set(agents)];
  }

  if (doc.agentMap !== undefined) {
    if (!doc.agentMap || typeof doc.agentMap !== "object" || Array.isArray(doc.agentMap)) {
      throw new Error("params.charts.agentMap must be an object of string->string");
    }

    const pairs = Object.entries(doc.agentMap as Record<string, unknown>).map(([source, dest]) => {
      if (typeof source !== "string" || source.length === 0 || typeof dest !== "string" || dest.length === 0) {
        throw new Error("params.charts.agentMap must contain only non-empty string keys and values");
      }
      return [source, dest] as const;
    });

    parsed.agentMap = Object.fromEntries(pairs);
  }

  return parsed;
}

export function materializeChartParameterizedResources(
  resources: SeedResource[],
  templateParams: Record<string, unknown>,
  chartConfig: ChartsParamConfig,
): SeedResource[] {
  const out: SeedResource[] = [];

  for (const resource of resources) {
    if (resource.resourceType !== "monitorChart") {
      const rendered = renderTemplate(resource, templateParams);
      if (rendered.unresolved.length > 0) {
        throw new Error(`Unresolved placeholders: ${rendered.unresolved.join(", ")}`);
      }
      out.push(rendered.value);
      continue;
    }

    const chartResources = materializeMonitorChart(resource, templateParams, chartConfig);
    out.push(...chartResources);
  }

  return renumberMonitorChartIndexes(out);
}

function materializeMonitorChart(
  chart: MonitorChartResource,
  templateParams: Record<string, unknown>,
  chartConfig: ChartsParamConfig,
): MonitorChartResource[] {
  const rendered = renderTemplate(chart, templateParams);
  const unresolvedWithoutAgent = rendered.unresolved.filter((key) => key !== "agent");
  if (unresolvedWithoutAgent.length > 0) {
    throw new Error(`Unresolved placeholders: ${unresolvedWithoutAgent.join(", ")}`);
  }

  const mapped = applyAgentMap(rendered.value, chartConfig.agentMap ?? {});
  const hasAgentPlaceholder = containsAgentPlaceholder(mapped);
  if (!hasAgentPlaceholder) {
    return [withDerivedCustomIdentityKey(mapped)];
  }

  const agents = chartConfig.agents ?? [];
  if (agents.length === 0) {
    throw new Error(
      "Found monitor chart template containing ${agent}, but params.charts.agents is missing or empty",
    );
  }

  return agents.map((agent) => {
    const expanded = renderTemplate(mapped, { ...templateParams, agent });
    const unresolved = expanded.unresolved.filter((key) => key !== "agent");
    if (unresolved.length > 0) {
      throw new Error(`Unresolved placeholders: ${unresolved.join(", ")}`);
    }

    return withDerivedCustomIdentityKey(expanded.value);
  });
}

function withDerivedCustomIdentityKey(chart: MonitorChartResource): MonitorChartResource {
  if (chart.kind !== "custom") {
    return chart;
  }

  const title = chart.config?.title;
  if (!title || typeof title !== "string") {
    return chart;
  }

  const ordinal = parseOrdinalFromIdentityKey(chart.identity.key);
  return {
    ...chart,
    identity: {
      ...chart.identity,
      key: makeCustomIdentityKey(title, ordinal),
    },
  };
}

function parseOrdinalFromIdentityKey(identityKey: string): number {
  const match = identityKey.match(/:(\d+)$/);
  if (!match) return 1;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.floor(parsed);
}

function makeCustomIdentityKey(title: string, ordinal: number): string {
  return `custom:${slugify(title)}:${ordinal}`;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function containsAgentPlaceholder(input: unknown): boolean {
  let found = false;
  walk(input, (value) => {
    if (found || typeof value !== "string") return;
    if (value.includes("${agent}")) {
      found = true;
    }
  });
  return found;
}

function applyAgentMap(chart: MonitorChartResource, agentMap: Record<string, string>): MonitorChartResource {
  if (Object.keys(agentMap).length === 0) {
    return chart;
  }

  const entries = Object.entries(agentMap).sort((a, b) => b[0].length - a[0].length);
  return deepMap(chart, (value) => {
    if (typeof value !== "string") return value;
    let next = value;
    for (const [source, dest] of entries) {
      next = next.split(source).join(dest);
    }
    return next;
  }) as MonitorChartResource;
}

function renumberMonitorChartIndexes(resources: SeedResource[]): SeedResource[] {
  const indexByView = new Map<string, number>();

  return resources.map((resource) => {
    if (resource.resourceType !== "monitorChart") {
      return resource;
    }

    const next = indexByView.get(resource.parentViewName) ?? 0;
    indexByView.set(resource.parentViewName, next + 1);

    return {
      ...resource,
      index: next,
    };
  });
}

function deepMap(input: unknown, map: (value: unknown) => unknown): unknown {
  const mapped = map(input);
  if (mapped !== input) {
    return mapped;
  }

  if (Array.isArray(input)) {
    return input.map((item) => deepMap(item, map));
  }

  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = deepMap(v, map);
    }
    return out;
  }

  return input;
}

function walk(input: unknown, fn: (value: unknown) => void): void {
  fn(input);
  if (Array.isArray(input)) {
    input.forEach((item) => walk(item, fn));
    return;
  }
  if (input && typeof input === "object") {
    Object.values(input).forEach((value) => walk(value, fn));
  }
}
