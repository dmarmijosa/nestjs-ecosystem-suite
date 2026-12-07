import type { StandardJSONSchemaV1, StandardSchemaV1 } from '@standard-schema/spec';

/**
 * OpenAPI 3.1 / JSON Schema Draft 2020-12 Schema Object.
 */
export type JsonSchema = Record<string, unknown>;

/**
 * Any supported schema input:
 * - A `StandardJSONSchemaV1` (e.g. Zod v4+, ArkType, or any library implementing `~standard.jsonSchema`)
 * - A `StandardSchemaV1` (e.g. Valibot, handled via `fallbackConverter` or graceful fallback when `strict: false`)
 * - A plain JSON Schema object
 */
export type SchemaInput = StandardJSONSchemaV1 | StandardSchemaV1 | JsonSchema;

/**
 * Extra OpenAPI metadata attachable to any schema via `withOpenApiMeta(schema, meta)`.
 */
export interface OpenApiSchemaMeta {
  /** Component schema name for `$ref` registration under `components.schemas`. */
  id?: string;
  title?: string;
  description?: string;
  example?: unknown;
  examples?: unknown[];
  deprecated?: boolean;
}

/**
 * Schema registry interface used to collect named schemas for `components.schemas`.
 */
export interface SchemaRegistryLike {
  register(name: string, schema: SchemaInput, options?: ToOpenApiSchemaOptions): JsonSchema;
  get(name: string): JsonSchema | undefined;
  has(name: string): boolean;
  toComponentsSchemas(): Record<string, JsonSchema>;
}

/**
 * Options for `toOpenApiSchema()`.
 */
export interface ToOpenApiSchemaOptions {
  /** Whether to generate the `'input'` or `'output'` JSON Schema. Defaults to `'input'`. */
  io?: 'input' | 'output';
  /** Target JSON Schema dialect. Defaults to `'draft-2020-12'` (OpenAPI 3.1 native). */
  target?: StandardJSONSchemaV1.Target;
  /** Strip the top-level `$schema` keyword when embedding in OpenAPI 3.1. Defaults to `true`. */
  stripDollarSchema?: boolean;
  /**
   * When `true` (default), throws `UnsupportedSchemaError` if a `StandardSchemaV1` does not
   * expose `~standard.jsonSchema` and no `fallbackConverter` handles it.
   * When `false`, gracefully falls back to `{}`.
   */
  strict?: boolean;
  /** Optional schema registry for automatic `$ref` extraction of named schemas. */
  registry?: SchemaRegistryLike;
  /** Optional custom fallback converter (e.g. `@valibot/to-json-schema`) for libraries without `~standard.jsonSchema`. */
  fallbackConverter?: (
    schema: StandardSchemaV1,
    options: ToOpenApiSchemaOptions,
  ) => JsonSchema | undefined;
  /** Vendor-specific library options forwarded to `~standard.jsonSchema`. */
  libraryOptions?: Record<string, unknown>;
}

// ============================================================================
// OpenAPI 3.1.0 Document Types
// ============================================================================

export type HttpMethod =
  | 'get'
  | 'post'
  | 'put'
  | 'delete'
  | 'patch'
  | 'options'
  | 'head'
  | 'trace';

export interface OpenApiContact {
  name?: string;
  url?: string;
  email?: string;
}

export interface OpenApiLicense {
  name: string;
  identifier?: string;
  url?: string;
}

export interface OpenApiInfo {
  title: string;
  version: string;
  summary?: string;
  description?: string;
  termsOfService?: string;
  contact?: OpenApiContact;
  license?: OpenApiLicense;
}

export interface OpenApiServerVariable {
  enum?: string[];
  default: string;
  description?: string;
}

export interface OpenApiServer {
  url: string;
  description?: string;
  variables?: Record<string, OpenApiServerVariable>;
}

export interface OpenApiExternalDocs {
  description?: string;
  url: string;
}

export interface OpenApiTag {
  name: string;
  description?: string;
  externalDocs?: OpenApiExternalDocs;
}

export type OpenApiSecurityRequirement = Record<string, string[]>;

export interface OpenApiSecurityScheme {
  type: 'apiKey' | 'http' | 'mutualTLS' | 'oauth2' | 'openIdConnect';
  description?: string;
  name?: string;
  in?: 'query' | 'header' | 'cookie';
  scheme?: string;
  bearerFormat?: string;
  flows?: Record<string, unknown>;
  openIdConnectUrl?: string;
}

export interface OpenApiMediaType {
  schema?: JsonSchema;
  example?: unknown;
  examples?: Record<string, unknown>;
}

export interface OpenApiParameter {
  name: string;
  in: 'query' | 'header' | 'path' | 'cookie';
  description?: string;
  required?: boolean;
  deprecated?: boolean;
  style?: string;
  explode?: boolean;
  schema?: JsonSchema;
  example?: unknown;
}

export interface OpenApiRequestBody {
  description?: string;
  content: Record<string, OpenApiMediaType>;
  required?: boolean;
}

export interface OpenApiHeaderObject {
  description?: string;
  required?: boolean;
  deprecated?: boolean;
  schema?: JsonSchema;
}

export interface OpenApiResponse {
  description: string;
  headers?: Record<string, OpenApiHeaderObject>;
  content?: Record<string, OpenApiMediaType>;
}

export interface OpenApiOperation {
  tags?: string[];
  summary?: string;
  description?: string;
  operationId?: string;
  parameters?: OpenApiParameter[];
  requestBody?: OpenApiRequestBody;
  responses: Record<string, OpenApiResponse>;
  deprecated?: boolean;
  security?: OpenApiSecurityRequirement[];
}

export type OpenApiPathItem = Partial<Record<HttpMethod, OpenApiOperation>> & {
  summary?: string;
  description?: string;
};

export interface OpenApiComponents {
  schemas?: Record<string, JsonSchema>;
  securitySchemes?: Record<string, OpenApiSecurityScheme>;
}

export interface OpenApiDocument {
  openapi: '3.1.0';
  info: OpenApiInfo;
  servers?: OpenApiServer[];
  tags?: OpenApiTag[];
  paths: Record<string, OpenApiPathItem>;
  components?: OpenApiComponents;
  security?: OpenApiSecurityRequirement[];
  externalDocs?: OpenApiExternalDocs;
}

// ============================================================================
// Decorator Options & Metadata
// ============================================================================

export interface StandardApiOperationOptions {
  summary?: string;
  description?: string;
  operationId?: string;
  deprecated?: boolean;
  security?: OpenApiSecurityRequirement[];
  tags?: string[];
}

export interface StandardApiBodyOptions {
  description?: string;
  required?: boolean;
  contentType?: string;
  example?: unknown;
  examples?: Record<string, unknown>;
}

export interface StandardApiQueryOptions {
  description?: string;
  required?: boolean;
  style?: string;
  explode?: boolean;
}

export interface StandardApiParamOptions {
  description?: string;
  required?: boolean;
  example?: unknown;
  deprecated?: boolean;
}

export interface StandardApiHeaderOptions {
  description?: string;
  required?: boolean;
  example?: unknown;
  deprecated?: boolean;
}

export interface StandardApiResponseHeaderOptions {
  description?: string;
  required?: boolean;
  deprecated?: boolean;
  schema?: SchemaInput;
}

export interface StandardApiResponseOptions {
  description?: string;
  contentType?: string;
  example?: unknown;
  headers?: Record<string, StandardApiResponseHeaderOptions>;
}

export interface BodyMetadata {
  schema: SchemaInput;
  options?: StandardApiBodyOptions;
}

export interface QueryMetadata {
  schema: SchemaInput;
  options?: StandardApiQueryOptions;
}

export interface ParamMetadata {
  name: string;
  schema: SchemaInput;
  options?: StandardApiParamOptions;
}

export interface HeaderMetadata {
  name: string;
  schema: SchemaInput;
  options?: StandardApiHeaderOptions;
}

export interface ResponseMetadata {
  status: string;
  schema?: SchemaInput;
  options?: StandardApiResponseOptions;
}

// ============================================================================
// Builder, Scalar UI & Module Config
// ============================================================================

export interface OpenApiDocumentConfig {
  title: string;
  version: string;
  summary?: string;
  description?: string;
  termsOfService?: string;
  contact?: OpenApiContact;
  license?: OpenApiLicense;
  servers?: OpenApiServer[];
  tags?: OpenApiTag[];
  securitySchemes?: Record<string, OpenApiSecurityScheme>;
  security?: OpenApiSecurityRequirement[];
  externalDocs?: OpenApiExternalDocs;
  /** Optional global route prefix (e.g. `'/api/v1'`) prepended to all discovered paths. */
  globalPrefix?: string;
  /** Whether to throw on schemas lacking `~standard.jsonSchema`. Defaults to `true`. */
  strict?: boolean;
  /** Optional fallback converter for Standard Schema libraries without `~standard.jsonSchema`. */
  fallbackConverter?: ToOpenApiSchemaOptions['fallbackConverter'];
}

export type ScalarTheme =
  | 'default'
  | 'alternate'
  | 'moon'
  | 'purple'
  | 'solarized'
  | 'bluePlanet'
  | 'deepSpace'
  | 'saturn'
  | 'kepler'
  | 'elysiajs'
  | 'fastify'
  | 'mars'
  | 'laserwave'
  | 'none'
  | (string & {});

export interface ScalarUiOptions {
  theme?: ScalarTheme;
  layout?: 'modern' | 'classic';
  darkMode?: boolean;
  hideModels?: boolean;
  hideDownloadButton?: boolean;
  /** Custom CDN script URL for `@scalar/api-reference`. */
  cdnUrl?: string;
  /** Custom HTML `<title>`. Defaults to the OpenAPI `title`. */
  title?: string;
  favicon?: string;
  customCss?: string;
}

export interface StandardOpenApiModuleOptions extends OpenApiDocumentConfig {
  /** Path where Scalar API Reference UI is served. Defaults to `'/docs'`. */
  docsPath?: string;
  /** Path where the OpenAPI 3.1.0 JSON document is served. Defaults to `'/openapi.json'`. */
  jsonPath?: string;
  /** Scalar UI customization options. */
  scalar?: ScalarUiOptions;
  /** Set to `false` to disable mounting docs/json endpoints (e.g. in production). Defaults to `true`. */
  enabled?: boolean;
}

export interface ProgrammaticRouteDefinition {
  method: HttpMethod;
  path: string;
  tags?: string[];
  operation?: StandardApiOperationOptions;
  body?: BodyMetadata;
  queries?: QueryMetadata[];
  params?: ParamMetadata[];
  headers?: HeaderMetadata[];
  responses?: ResponseMetadata[];
}
