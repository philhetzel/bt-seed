const PLACEHOLDER_REGEX = /\$\{([a-zA-Z0-9_.-]+)\}/g;

/**
 * Object keys whose string values contain embedded source code (e.g. inline JS
 * for Braintrust trace custom views).  These use JavaScript template-literal
 * syntax (`${var}`) which collides with bt-seed's placeholder syntax, so the
 * template engine must skip them during rendering *and* the unresolved-placeholder
 * check.
 */
const EMBEDDED_CODE_KEYS: ReadonlySet<string> = new Set(["code"]);

export type ParamScope = "project" | "explicit";

export interface RenderResult<T> {
  value: T;
  unresolved: string[];
}

export function resolveParams(
  paramsDoc: unknown,
  scope: ParamScope,
  destinationProjectKey: string,
): Record<string, unknown> {
  if (!paramsDoc) return {};
  if (typeof paramsDoc !== "object" || Array.isArray(paramsDoc)) {
    throw new Error("Params file must contain a JSON object at top level");
  }

  const topLevel = paramsDoc as Record<string, unknown>;

  if (scope === "explicit") {
    return topLevel;
  }

  const byProject = topLevel[destinationProjectKey];
  if (byProject === undefined) {
    throw new Error(`No params found for project key '${destinationProjectKey}'`);
  }
  if (!byProject || typeof byProject !== "object" || Array.isArray(byProject)) {
    throw new Error(`Params for project '${destinationProjectKey}' must be an object`);
  }

  return byProject as Record<string, unknown>;
}

export function renderTemplate<T>(input: T, params: Record<string, unknown>): RenderResult<T> {
  const unresolved = new Set<string>();
  const rendered = renderValue(input, params, unresolved) as T;
  return {
    value: rendered,
    unresolved: [...unresolved].sort(),
  };
}

export function assertNoUnresolvedPlaceholders(rendered: unknown): void {
  const unresolved = findUnresolvedPlaceholders(rendered);
  if (unresolved.length > 0) {
    throw new Error(`Unresolved placeholders: ${unresolved.join(", ")}`);
  }
}

function renderValue(
  input: unknown,
  params: Record<string, unknown>,
  unresolved: Set<string>,
): unknown {
  if (typeof input === "string") {
    return renderString(input, params, unresolved);
  }

  if (Array.isArray(input)) {
    return input.map((item) => renderValue(item, params, unresolved));
  }

  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = EMBEDDED_CODE_KEYS.has(k) ? v : renderValue(v, params, unresolved);
    }
    return out;
  }

  return input;
}

function renderString(
  template: string,
  params: Record<string, unknown>,
  unresolved: Set<string>,
): unknown {
  const wholeMatch = template.match(/^\$\{([a-zA-Z0-9_.-]+)\}$/);
  if (wholeMatch) {
    const key = wholeMatch[1] as string;
    if (!(key in params)) {
      unresolved.add(key);
      return template;
    }
    return params[key];
  }

  return template.replace(PLACEHOLDER_REGEX, (_match, key: string) => {
    if (!(key in params)) {
      unresolved.add(key);
      return `\${${key}}`;
    }

    const value = params[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      return String(value);
    }

    return JSON.stringify(value);
  });
}

function findUnresolvedPlaceholders(input: unknown): string[] {
  const found = new Set<string>();
  walk(input, (value) => {
    if (typeof value !== "string") return;
    let match: RegExpExecArray | null;
    while ((match = PLACEHOLDER_REGEX.exec(value)) !== null) {
      found.add(match[1] as string);
    }
    PLACEHOLDER_REGEX.lastIndex = 0;
  });
  return [...found].sort();
}

function walk(input: unknown, fn: (v: unknown) => void, key?: string): void {
  if (key !== undefined && EMBEDDED_CODE_KEYS.has(key)) return;
  fn(input);
  if (Array.isArray(input)) {
    input.forEach((item) => walk(item, fn));
    return;
  }
  if (input && typeof input === "object") {
    for (const [k, v] of Object.entries(input)) {
      walk(v, fn, k);
    }
  }
}
