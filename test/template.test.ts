import { describe, expect, it } from "vitest";
import {
  assertNoUnresolvedPlaceholders,
  renderTemplate,
  resolveParams,
} from "../src/seed/template.js";

describe("template", () => {
  it("resolves whole-string placeholders as typed values", () => {
    const input = {
      filter: "${agents}",
      projectId: "${project}",
    };

    const rendered = renderTemplate(input, {
      agents: ["agent-a", "agent-b"],
      project: "proj-123",
    });

    expect(rendered.unresolved).toEqual([]);
    expect(rendered.value).toEqual({
      filter: ["agent-a", "agent-b"],
      projectId: "proj-123",
    });
  });

  it("resolves inline placeholders with JSON stringification for non-scalars", () => {
    const input = {
      query: "agent IN ${agents}",
      env: "${env}",
    };

    const rendered = renderTemplate(input, {
      agents: ["a", "b"],
      env: "prod",
    });

    expect(rendered.unresolved).toEqual([]);
    expect(rendered.value).toEqual({
      query: 'agent IN ["a","b"]',
      env: "prod",
    });
  });

  it("tracks unresolved placeholders and strict assertion fails", () => {
    const input = {
      value: "${missing}",
      nested: ["prefix-${alsoMissing}"],
    };

    const rendered = renderTemplate(input, {});
    expect(rendered.unresolved).toEqual(["alsoMissing", "missing"]);
    expect(() => assertNoUnresolvedPlaceholders(rendered.value)).toThrow(
      /Unresolved placeholders/,
    );
  });

  it("skips embedded code keys during rendering and unresolved checks", () => {
    const input = {
      projectId: "${project}",
      function_data: {
        data: {
          code: "items.map((item, i) => `key-${i}`)",
          type: "inline",
        },
      },
    };

    const rendered = renderTemplate(input, { project: "proj-123" });
    expect(rendered.unresolved).toEqual([]);
    expect(rendered.value).toEqual({
      projectId: "proj-123",
      function_data: {
        data: {
          code: "items.map((item, i) => `key-${i}`)",
          type: "inline",
        },
      },
    });

    expect(() => assertNoUnresolvedPlaceholders(rendered.value)).not.toThrow();
  });

  it("resolves project-scope params", () => {
    const paramsDoc = {
      "project-abc": { agents: ["x"] },
    };

    expect(resolveParams(paramsDoc, "project", "project-abc")).toEqual({
      agents: ["x"],
    });
  });
});
