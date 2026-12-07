import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';
import type {
  JsonSchema,
  OpenApiSchemaMeta,
  SchemaInput,
  SchemaRegistryLike,
  ToOpenApiSchemaOptions,
} from './types.js';

const schemaMetaStore = new WeakMap<object, OpenApiSchemaMeta>();
const globalNamedSchemas = new Map<string, SchemaInput>();

/**
 * Error thrown when a schema cannot be converted to JSON Schema in `strict` mode.
 */
export class UnsupportedSchemaError extends Error {
  readonly vendor?: string;

  constructor(message: string, vendor?: string) {
    super(message);
    this.name = 'UnsupportedSchemaError';
    this.vendor = vendor;
  }
}

/**
 * Type guard checking whether a value implements `StandardSchemaV1`.
 */
export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (typeof value !== 'object' || value === null) return false;
  const standard = (value as Record<string, unknown>)['~standard'];
  return (
    typeof standard === 'object' &&
    standard !== null &&
    (standard as Record<string, unknown>)['version'] === 1 &&
    typeof (standard as Record<string, unknown>)['validate'] === 'function'
  );
}

/**
 * Type guard checking whether a value implements `StandardJSONSchemaV1`.
 */
export function isStandardJsonSchema(value: unknown): value is StandardJSONSchemaV1 {
  if (typeof value !== 'object' || value === null) return false;
  const standard = (value as Record<string, unknown>)['~standard'];
  if (typeof standard !== 'object' || standard === null) return false;
  const std = standard as Record<string, unknown>;
  const jsonSchema = std['jsonSchema'];
  return (
    std['version'] === 1 &&
    typeof jsonSchema === 'object' &&
    jsonSchema !== null &&
    typeof (jsonSchema as Record<string, unknown>)['input'] === 'function' &&
    typeof (jsonSchema as Record<string, unknown>)['output'] === 'function'
  );
}

/**
 * Type guard checking whether a value is a plain JSON Schema object.
 */
export function isPlainJsonSchema(value: unknown): value is JsonSchema {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  return !('~standard' in value);
}

/**
 * Attaches OpenAPI metadata (`id`, `title`, `description`, `example`, `examples`, `deprecated`)
 * to any schema without mutating the schema object itself.
 *
 * When `id` is provided and a `SchemaRegistry` is used (automatically done by
 * `StandardOpenApiBuilder`), the schema is emitted under `components.schemas[id]`
 * and referenced via `{ $ref: '#/components/schemas/<id>' }`.
 */
export function withOpenApiMeta<T extends object>(schema: T, meta: OpenApiSchemaMeta): T {
  const existing = schemaMetaStore.get(schema);
  schemaMetaStore.set(schema, { ...existing, ...meta });
  return schema;
}

/**
 * Retrieves OpenAPI metadata previously attached via `withOpenApiMeta` or `registerSchema`.
 */
export function getOpenApiMeta(schema: unknown): OpenApiSchemaMeta | undefined {
  if (typeof schema !== 'object' || schema === null) return undefined;
  return schemaMetaStore.get(schema);
}

/**
 * Registers a named schema for `$ref` reuse across OpenAPI documents and attaches `{ id: name }`
 * metadata to the schema. Returns the same schema instance for convenient inline use.
 */
export function registerSchema<T extends SchemaInput>(name: string, schema: T): T {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Schema name passed to registerSchema() must be a non-empty string.');
  }
  withOpenApiMeta(schema, { id: trimmed });
  globalNamedSchemas.set(trimmed, schema);
  return schema;
}

/**
 * Returns all schemas registered globally via `registerSchema()`.
 */
export function getRegisteredSchemas(): ReadonlyMap<string, SchemaInput> {
  return globalNamedSchemas;
}

/**
 * Clears globally registered schemas. Useful for test isolation.
 */
export function clearRegisteredSchemas(): void {
  globalNamedSchemas.clear();
}

/**
 * Collects named schemas during OpenAPI document generation so they can be emitted under
 * `components.schemas` and referenced with `$ref`.
 */
export class SchemaRegistry implements SchemaRegistryLike {
  private readonly schemas = new Map<string, JsonSchema>();
  private readonly inProgress = new Set<string>();

  register(name: string, schema: SchemaInput, options?: ToOpenApiSchemaOptions): JsonSchema {
    const ref: JsonSchema = { $ref: `#/components/schemas/${name}` };

    if (this.schemas.has(name) || this.inProgress.has(name)) {
      return ref;
    }

    this.inProgress.add(name);
    try {
      const converted = convertSchemaDirect(schema, {
        ...options,
        registry: this,
      });
      this.schemas.set(name, converted);
    } finally {
      this.inProgress.delete(name);
    }

    return ref;
  }

  get(name: string): JsonSchema | undefined {
    return this.schemas.get(name);
  }

  has(name: string): boolean {
    return this.schemas.has(name);
  }

  toComponentsSchemas(): Record<string, JsonSchema> {
    const result: Record<string, JsonSchema> = {};
    for (const [name, schema] of this.schemas.entries()) {
      result[name] = schema;
    }
    return result;
  }

  clear(): void {
    this.schemas.clear();
    this.inProgress.clear();
  }
}

function applyMetaOverrides(jsonSchema: JsonSchema, meta?: OpenApiSchemaMeta): JsonSchema {
  if (!meta) return jsonSchema;
  const output: JsonSchema = { ...jsonSchema };
  if (meta.title !== undefined) output['title'] = meta.title;
  if (meta.description !== undefined) output['description'] = meta.description;
  if (meta.example !== undefined) output['example'] = meta.example;
  if (meta.examples !== undefined) output['examples'] = meta.examples;
  if (meta.deprecated !== undefined) output['deprecated'] = meta.deprecated;
  return output;
}

function cloneJsonSchema(schema: JsonSchema): JsonSchema {
  return structuredClone(schema);
}

function convertSchemaDirect(
  schema: SchemaInput,
  options: ToOpenApiSchemaOptions = {},
): JsonSchema {
  const {
    io = 'input',
    target = 'draft-2020-12',
    stripDollarSchema = true,
    strict = true,
    fallbackConverter,
    libraryOptions,
  } = options;

  const meta = getOpenApiMeta(schema);
  let converted: JsonSchema;

  if (isStandardJsonSchema(schema)) {
    const converter = schema['~standard'].jsonSchema;
    const convertFn = io === 'output' ? converter.output : converter.input;
    try {
      converted = cloneJsonSchema(convertFn({ target, libraryOptions }));
    } catch (err) {
      // If draft-2020-12 isn't supported by a vendor and user didn't explicitly pick a target,
      // try draft-07 before failing.
      if (options.target === undefined && target === 'draft-2020-12') {
        try {
          converted = cloneJsonSchema(convertFn({ target: 'draft-07', libraryOptions }));
        } catch {
          throw err;
        }
      } else {
        throw err;
      }
    }
  } else if (isStandardSchema(schema)) {
    const vendor = schema['~standard'].vendor;
    const fallbackResult = fallbackConverter?.(schema, options);
    if (fallbackResult) {
      converted = cloneJsonSchema(fallbackResult);
    } else if (!strict) {
      converted = {};
    } else {
      throw new UnsupportedSchemaError(
        `Standard Schema from vendor "${vendor}" does not implement StandardJSONSchemaV1 (~standard.jsonSchema). ` +
          `Use a StandardJSONSchemaV1-compatible library (e.g. Zod v4+, ArkType), pass a custom "fallbackConverter" ` +
          `(e.g. wrapping @valibot/to-json-schema), pass a plain JSON Schema object, or set "strict: false".`,
        vendor,
      );
    }
  } else if (isPlainJsonSchema(schema)) {
    converted = cloneJsonSchema(schema);
  } else if (!strict) {
    converted = {};
  } else {
    throw new UnsupportedSchemaError(
      'Unsupported schema passed to toOpenApiSchema(). Expected a StandardJSONSchemaV1, StandardSchemaV1, or plain JSON Schema object.',
    );
  }

  if (stripDollarSchema && '$schema' in converted) {
    delete converted['$schema'];
  }

  return applyMetaOverrides(converted, meta);
}

/**
 * Converts a `StandardJSONSchemaV1`, `StandardSchemaV1`, or plain JSON Schema object
 * into an OpenAPI 3.1-compatible JSON Schema (Draft 2020-12).
 *
 * If `options.registry` is provided and the schema has an `id` attached via
 * `withOpenApiMeta(schema, { id })` or `registerSchema(name, schema)`, the schema is
 * registered in `options.registry` and `{ $ref: '#/components/schemas/<id>' }` is returned.
 */
export function toOpenApiSchema(
  schema: SchemaInput,
  options: ToOpenApiSchemaOptions = {},
): JsonSchema {
  const meta = getOpenApiMeta(schema);
  if (options.registry && meta?.id) {
    return options.registry.register(meta.id, schema, options);
  }
  return convertSchemaDirect(schema, options);
}
