import { JobRadarError } from "./errors.js";

/** The JSON Schema types the validator knows. */
export type JsonSchemaType = "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";

/**
 * The subset of JSON Schema that job-radar validates: enough to describe model output and to be sent to a
 * provider as it is. Keywords outside the subset are not part of the type, so they cannot be checked by mistake.
 */
export interface JsonSchema {
  type?: JsonSchemaType | readonly JsonSchemaType[];
  description?: string;
  properties?: Readonly<Record<string, JsonSchema>>;
  required?: readonly string[];
  /** `false` rejects properties that `properties` does not list. */
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: readonly (string | number | boolean | null)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  /** A regular expression (JavaScript syntax, without flags) that a string must match anywhere; anchor it with `^` and `$` to match the whole text. Keep to the subset providers accept: no look-around, no back-references. */
  pattern?: string;
  minItems?: number;
  maxItems?: number;
}

const compiledPatterns = new Map<string, RegExp>();

/** The expression of a schema's `pattern`. A pattern that is not a valid expression is a mistake of the schema's author, not of the data. */
function compiledPattern(pattern: string): RegExp {
  const known = compiledPatterns.get(pattern);
  if (known) return known;
  let expression: RegExp;
  try {
    expression = new RegExp(pattern, "u");
  } catch {
    throw new JobRadarError("INVALID_OPTION", `The schema has a pattern that is not a valid regular expression: ${pattern}`);
  }
  compiledPatterns.set(pattern, expression);
  return expression;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesType(type: JsonSchemaType, value: unknown): boolean {
  switch (type) {
    case "object":
      return isRecord(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
  }
}

function describeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function collect(schema: JsonSchema, value: unknown, path: string, problems: string[]): void {
  if (schema.type !== undefined) {
    const types = typeof schema.type === "string" ? [schema.type] : schema.type;
    if (!types.some((type) => matchesType(type, value))) {
      problems.push(`${path}: expected ${types.join(" or ")}, got ${describeType(value)}`);
      return;
    }
  }
  if (schema.enum && !schema.enum.some((allowed) => allowed === value)) {
    problems.push(`${path}: not one of the allowed values`);
    return;
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${path}: below the minimum ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${path}: above the maximum ${schema.maximum}`);
  }
  if (typeof value === "string" && schema.minLength !== undefined && value.length < schema.minLength) {
    problems.push(`${path}: shorter than ${schema.minLength} characters`);
  }
  if (typeof value === "string" && schema.pattern !== undefined && !compiledPattern(schema.pattern).test(value)) {
    problems.push(`${path}: does not match the pattern ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) problems.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${path}: more than ${schema.maxItems} items`);
    const itemSchema = schema.items;
    if (itemSchema) value.forEach((item, index) => collect(itemSchema, item, `${path}[${index}]`, problems));
  }
  if (isRecord(value)) {
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(value, name)) problems.push(`${path}.${name}: missing`);
    }
    for (const [name, child] of Object.entries(value)) {
      const childSchema = schema.properties && Object.hasOwn(schema.properties, name) ? schema.properties[name] : undefined;
      if (childSchema) collect(childSchema, child, `${path}.${name}`, problems);
      else if (schema.additionalProperties === false) problems.push(`${path}: has a property the schema does not list`);
    }
  }
}

/**
 * What is wrong with `value` against `schema`, one line per problem with its path (`$.positions[0].title`).
 * An empty list means the value is valid. The lines contain no values and no property names that the schema does
 * not list, so text a model was steered into writing does not reach the repair prompt or a log.
 */
export function schemaProblems(schema: JsonSchema, value: unknown): string[] {
  const problems: string[] = [];
  collect(schema, value, "$", problems);
  return problems;
}
