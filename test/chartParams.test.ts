import { describe, expect, it } from "vitest";

import {
  materializeChartParameterizedResources,
  parseChartsParamConfig,
} from "../src/seed/chartParams.js";
import type { SeedResource } from "../src/seed/bundle.js";

describe("chart parameterization", () => {
  it("expands ${agent} templates into one chart per destination agent", () => {
    const resources: SeedResource[] = [
      {
        resourceType: "monitorCustomView",
        identity: { name: "Ops" },
        name: "Ops",
        options: {
          viewType: "monitor",
          options: {
            projectId: "${project}",
            type: "project",
          },
        },
        viewData: {},
      },
      {
        resourceType: "monitorChart",
        identity: { parentViewName: "Ops", key: "custom:latency:1" },
        parentViewName: "Ops",
        index: 0,
        kind: "custom",
        config: {
          title: "Latency ${agent}",
          definition: {
            filter: "span.name='${agent}' and project='${project}'",
          },
        },
      },
    ];

    const materialized = materializeChartParameterizedResources(
      resources,
      { project: "proj-123" },
      { agents: ["agent-b", "agent-c"] },
    );

    const charts = materialized.filter((r) => r.resourceType === "monitorChart");
    expect(charts).toHaveLength(2);
    expect(charts).toMatchObject([
      {
        identity: { key: "custom:latency-agent-b:1" },
        index: 0,
        config: {
          title: "Latency agent-b",
          definition: { filter: "span.name='agent-b' and project='proj-123'" },
        },
      },
      {
        identity: { key: "custom:latency-agent-c:1" },
        index: 1,
        config: {
          title: "Latency agent-c",
          definition: { filter: "span.name='agent-c' and project='proj-123'" },
        },
      },
    ]);
  });

  it("rewrites hardcoded source agent tokens using agentMap", () => {
    const resources: SeedResource[] = [
      {
        resourceType: "monitorChart",
        identity: { parentViewName: "Ops", key: "custom:latency:1" },
        parentViewName: "Ops",
        index: 0,
        kind: "custom",
        config: {
          title: "Latency for agent-a",
          definition: {
            filter: "span.name='agent-a' and metadata.agent='agent-a'",
          },
        },
      },
    ];

    const materialized = materializeChartParameterizedResources(
      resources,
      {},
      { agentMap: { "agent-a": "agent-z" } },
    );

    const chart = materialized[0];
    expect(chart).toMatchObject({
      identity: { key: "custom:latency-for-agent-z:1" },
      config: {
        title: "Latency for agent-z",
        definition: {
          filter: "span.name='agent-z' and metadata.agent='agent-z'",
        },
      },
    });
  });

  it("fails when ${agent} is present but charts.agents is missing", () => {
    const resources: SeedResource[] = [
      {
        resourceType: "monitorChart",
        identity: { parentViewName: "Ops", key: "custom:latency:1" },
        parentViewName: "Ops",
        index: 0,
        kind: "custom",
        config: {
          title: "Latency ${agent}",
          definition: {
            filter: "span.name='${agent}'",
          },
        },
      },
    ];

    expect(() =>
      materializeChartParameterizedResources(resources, {}, {}),
    ).toThrow(/params\.charts\.agents/);
  });

  it("validates charts params schema", () => {
    expect(parseChartsParamConfig(undefined)).toEqual({});
    expect(parseChartsParamConfig({ agents: ["a", "a"], agentMap: { x: "y" } })).toEqual({
      agents: ["a"],
      agentMap: { x: "y" },
    });
    expect(() => parseChartsParamConfig({ agents: [1] })).toThrow(/agents/);
    expect(() => parseChartsParamConfig({ agentMap: { x: 1 } })).toThrow(/agentMap/);
  });
});
