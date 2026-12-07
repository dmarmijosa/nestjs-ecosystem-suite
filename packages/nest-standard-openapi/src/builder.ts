import { RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import {
  STANDARD_API_BODY,
  STANDARD_API_EXCLUDE,
  STANDARD_API_HEADERS,
  STANDARD_API_OPERATION,
  STANDARD_API_PARAMS,
  STANDARD_API_QUERY,
  STANDARD_API_RESPONSES,
  STANDARD_API_TAGS,
} from './constants.js';
import {
  getRegisteredSchemas,
  SchemaRegistry,
  toOpenApiSchema,
} from './schema-converter.js';
import type {
  BodyMetadata,
  HeaderMetadata,
  HttpMethod,
  JsonSchema,
  OpenApiComponents,
  OpenApiDocument,
  OpenApiDocumentConfig,
  OpenApiHeaderObject,
  OpenApiMediaType,
  OpenApiOperation,
  OpenApiParameter,
  OpenApiPathItem,
  OpenApiResponse,
  ParamMetadata,
  ProgrammaticRouteDefinition,
  QueryMetadata,
  ResponseMetadata,
  StandardApiOperationOptions,
  ToOpenApiSchemaOptions,
} from './types.js';

const DEFAULT_STATUS_DESCRIPTIONS: Record<string, string> = {
  '200': 'OK',
  '201': 'Created',
  '202': 'Accepted',
  '204': 'No Content',
  '301': 'Moved Permanently',
  '302': 'Found',
  '304': 'Not Modified',
  '400': 'Bad Request',
  '401': 'Unauthorized',
  '403': 'Forbidden',
  '404': 'Not Found',
  '405': 'Method Not Allowed',
  '409': 'Conflict',
  '410': 'Gone',
  '422': 'Unprocessable Entity',
  '429': 'Too Many Requests',
  '500': 'Internal Server Error',
  '502': 'Bad Gateway',
  '503': 'Service Unavailable',
  default: 'Default response',
};

const ALL_EXPANDED_METHODS: HttpMethod[] = [
  'get',
  'post',
  'put',
  'delete',
  'patch',
  'options',
  'head',
];

/**
 * Joins path segments into a clean, normalized OpenAPI path starting with `/`.
 */
export function normalizePath(...segments: Array<string | undefined>): string {
  const parts: string[] = [];
  for (const segment of segments) {
    if (!segment) continue;
    const trimmed = segment.replace(/^\/+|\/+$/g, '');
    if (trimmed) {
      parts.push(trimmed);
    }
  }
  return parts.length === 0 ? '/' : `/${parts.join('/')}`;
}

/**
 * Converts Express/Fastify `:param` (or `:param?`) path parameters into OpenAPI `{param}` syntax
 * and returns the list of discovered parameter names.
 */
export function convertExpressPathToOpenApi(path: string): {
  openApiPath: string;
  pathParams: string[];
} {
  const pathParams: string[] = [];
  const openApiPath = path.replace(/:([A-Za-z_][A-Za-z0-9_]*)\??/g, (_match, name: string) => {
    if (!pathParams.includes(name)) {
      pathParams.push(name);
    }
    return `{${name}}`;
  });

  // Also capture any pre-existing `{param}` segments
  const braceRegex = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = braceRegex.exec(openApiPath)) !== null) {
    const paramName = match[1];
    if (paramName && !pathParams.includes(paramName)) {
      pathParams.push(paramName);
    }
  }

  return { openApiPath, pathParams };
}

function requestMethodToHttpMethods(method: RequestMethod): HttpMethod[] {
  switch (method) {
    case RequestMethod.GET:
      return ['get'];
    case RequestMethod.POST:
      return ['post'];
    case RequestMethod.PUT:
      return ['put'];
    case RequestMethod.DELETE:
      return ['delete'];
    case RequestMethod.PATCH:
      return ['patch'];
    case RequestMethod.OPTIONS:
      return ['options'];
    case RequestMethod.HEAD:
      return ['head'];
    case RequestMethod.ALL:
      return ALL_EXPANDED_METHODS;
    default:
      return [];
  }
}

function expandQueryMetadata(
  queryMeta: QueryMetadata,
  converterOptions: ToOpenApiSchemaOptions,
): OpenApiParameter[] {
  // Convert without top-level $ref so we can inspect properties for query parameter expansion
  const schemaObj = toOpenApiSchema(queryMeta.schema, {
    ...converterOptions,
    io: 'input',
    registry: undefined,
  });

  const properties = schemaObj['properties'];
  if (
    typeof properties === 'object' &&
    properties !== null &&
    !Array.isArray(properties)
  ) {
    const requiredSet = new Set<string>(
      Array.isArray(schemaObj['required'])
        ? schemaObj['required'].filter((v): v is string => typeof v === 'string')
        : [],
    );

    const params: OpenApiParameter[] = [];
    for (const [propName, propSchemaRaw] of Object.entries(
      properties as Record<string, unknown>,
    )) {
      const propSchema: JsonSchema =
        typeof propSchemaRaw === 'object' && propSchemaRaw !== null
          ? { ...(propSchemaRaw as JsonSchema) }
          : {};

      const param: OpenApiParameter = {
        name: propName,
        in: 'query',
        required: queryMeta.options?.required ?? requiredSet.has(propName),
        schema: propSchema,
      };

      if (typeof propSchema['description'] === 'string') {
        param.description = propSchema['description'];
      }
      if (queryMeta.options?.style !== undefined) {
        param.style = queryMeta.options.style;
      }
      if (queryMeta.options?.explode !== undefined) {
        param.explode = queryMeta.options.explode;
      }

      params.push(param);
    }
    return params;
  }

  // Fallback for non-object query schema
  return [
    {
      name: 'query',
      in: 'query',
      required: queryMeta.options?.required ?? false,
      description: queryMeta.options?.description,
      schema: schemaObj,
    },
  ];
}

function buildOperation(
  route: ProgrammaticRouteDefinition,
  pathParams: string[],
  registry: SchemaRegistry,
  config: OpenApiDocumentConfig,
): OpenApiOperation {
  const baseConverterOpts: ToOpenApiSchemaOptions = {
    strict: config.strict ?? true,
    fallbackConverter: config.fallbackConverter,
    registry,
  };

  const operation: OpenApiOperation = {
    responses: {},
  };

  // Tags (merge route tags + operation tags)
  const mergedTags = Array.from(
    new Set([...(route.tags ?? []), ...(route.operation?.tags ?? [])]),
  );
  if (mergedTags.length > 0) {
    operation.tags = mergedTags;
  }

  if (route.operation?.summary !== undefined) {
    operation.summary = route.operation.summary;
  }
  if (route.operation?.description !== undefined) {
    operation.description = route.operation.description;
  }
  if (route.operation?.operationId !== undefined) {
    operation.operationId = route.operation.operationId;
  }
  if (route.operation?.deprecated !== undefined) {
    operation.deprecated = route.operation.deprecated;
  }
  if (route.operation?.security !== undefined) {
    operation.security = route.operation.security;
  }

  // Parameters: path, query, header
  const parameters: OpenApiParameter[] = [];
  const declaredPathParams = new Set<string>();

  for (const paramMeta of route.params ?? []) {
    declaredPathParams.add(paramMeta.name);
    const paramSchema = toOpenApiSchema(paramMeta.schema, {
      ...baseConverterOpts,
      io: 'input',
    });
    const param: OpenApiParameter = {
      name: paramMeta.name,
      in: 'path',
      required: paramMeta.options?.required ?? true,
      schema: paramSchema,
    };
    if (paramMeta.options?.description !== undefined) {
      param.description = paramMeta.options.description;
    } else if (typeof paramSchema['description'] === 'string') {
      param.description = paramSchema['description'];
    }
    if (paramMeta.options?.example !== undefined) {
      param.example = paramMeta.options.example;
    }
    if (paramMeta.options?.deprecated !== undefined) {
      param.deprecated = paramMeta.options.deprecated;
    }
    parameters.push(param);
  }

  // Auto-add any path params discovered from the route template that weren't decorated
  for (const discoveredParam of pathParams) {
    if (!declaredPathParams.has(discoveredParam)) {
      parameters.push({
        name: discoveredParam,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      });
    }
  }

  for (const queryMeta of route.queries ?? []) {
    parameters.push(...expandQueryMetadata(queryMeta, baseConverterOpts));
  }

  for (const headerMeta of route.headers ?? []) {
    const headerSchema = toOpenApiSchema(headerMeta.schema, {
      ...baseConverterOpts,
      io: 'input',
    });
    const param: OpenApiParameter = {
      name: headerMeta.name,
      in: 'header',
      required: headerMeta.options?.required ?? false,
      schema: headerSchema,
    };
    if (headerMeta.options?.description !== undefined) {
      param.description = headerMeta.options.description;
    } else if (typeof headerSchema['description'] === 'string') {
      param.description = headerSchema['description'];
    }
    if (headerMeta.options?.example !== undefined) {
      param.example = headerMeta.options.example;
    }
    if (headerMeta.options?.deprecated !== undefined) {
      param.deprecated = headerMeta.options.deprecated;
    }
    parameters.push(param);
  }

  if (parameters.length > 0) {
    operation.parameters = parameters;
  }

  // Request Body
  if (route.body) {
    const contentType = route.body.options?.contentType ?? 'application/json';
    const bodySchema = toOpenApiSchema(route.body.schema, {
      ...baseConverterOpts,
      io: 'input',
    });
    const mediaType: OpenApiMediaType = { schema: bodySchema };
    if (route.body.options?.example !== undefined) {
      mediaType.example = route.body.options.example;
    }
    if (route.body.options?.examples !== undefined) {
      mediaType.examples = route.body.options.examples;
    }

    operation.requestBody = {
      required: route.body.options?.required ?? true,
      content: {
        [contentType]: mediaType,
      },
    };
    if (route.body.options?.description !== undefined) {
      operation.requestBody.description = route.body.options.description;
    }
  }

  // Responses
  const responses = route.responses ?? [];
  if (responses.length === 0) {
    operation.responses['200'] = { description: DEFAULT_STATUS_DESCRIPTIONS['200'] ?? 'OK' };
  } else {
    for (const respMeta of responses) {
      const status = String(respMeta.status);
      const description =
        respMeta.options?.description ?? DEFAULT_STATUS_DESCRIPTIONS[status] ?? 'Response';
      const responseObj: OpenApiResponse = { description };

      if (respMeta.schema !== undefined) {
        const contentType = respMeta.options?.contentType ?? 'application/json';
        const respSchema = toOpenApiSchema(respMeta.schema, {
          ...baseConverterOpts,
          io: 'output',
        });
        const mediaType: OpenApiMediaType = { schema: respSchema };
        if (respMeta.options?.example !== undefined) {
          mediaType.example = respMeta.options.example;
        }
        responseObj.content = {
          [contentType]: mediaType,
        };
      }

      if (respMeta.options?.headers) {
        const headersObj: Record<string, OpenApiHeaderObject> = {};
        for (const [headerName, headerDef] of Object.entries(respMeta.options.headers)) {
          const h: OpenApiHeaderObject = {};
          if (headerDef.description !== undefined) h.description = headerDef.description;
          if (headerDef.required !== undefined) h.required = headerDef.required;
          if (headerDef.deprecated !== undefined) h.deprecated = headerDef.deprecated;
          if (headerDef.schema !== undefined) {
            h.schema = toOpenApiSchema(headerDef.schema, {
              ...baseConverterOpts,
              io: 'output',
            });
          }
          headersObj[headerName] = h;
        }
        responseObj.headers = headersObj;
      }

      operation.responses[status] = responseObj;
    }
  }

  return operation;
}

/**
 * Programmatically builds a valid **OpenAPI 3.1.0** document from an array of route definitions
 * without requiring a running NestJS application.
 */
export function buildOpenApiDocument(
  routes: ProgrammaticRouteDefinition[],
  config: OpenApiDocumentConfig,
): OpenApiDocument {
  const registry = new SchemaRegistry();
  const baseConverterOpts: ToOpenApiSchemaOptions = {
    strict: config.strict ?? true,
    fallbackConverter: config.fallbackConverter,
    registry,
  };

  // Pre-seed any schemas registered globally via registerSchema()
  for (const [name, schema] of getRegisteredSchemas().entries()) {
    registry.register(name, schema, { ...baseConverterOpts, io: 'input' });
  }

  const paths: Record<string, OpenApiPathItem> = {};

  for (const route of routes) {
    const fullPath = normalizePath(config.globalPrefix, route.path);
    const { openApiPath, pathParams } = convertExpressPathToOpenApi(fullPath);

    if (!paths[openApiPath]) {
      paths[openApiPath] = {};
    }

    paths[openApiPath][route.method] = buildOperation(route, pathParams, registry, config);
  }

  const document: OpenApiDocument = {
    openapi: '3.1.0',
    info: {
      title: config.title,
      version: config.version,
      ...(config.summary !== undefined ? { summary: config.summary } : {}),
      ...(config.description !== undefined ? { description: config.description } : {}),
      ...(config.termsOfService !== undefined ? { termsOfService: config.termsOfService } : {}),
      ...(config.contact !== undefined ? { contact: config.contact } : {}),
      ...(config.license !== undefined ? { license: config.license } : {}),
    },
    paths,
  };

  if (config.servers && config.servers.length > 0) {
    document.servers = config.servers;
  }
  if (config.tags && config.tags.length > 0) {
    document.tags = config.tags;
  }
  if (config.security && config.security.length > 0) {
    document.security = config.security;
  }
  if (config.externalDocs) {
    document.externalDocs = config.externalDocs;
  }

  const componentSchemas = registry.toComponentsSchemas();
  const hasSchemas = Object.keys(componentSchemas).length > 0;
  const hasSecuritySchemes =
    config.securitySchemes !== undefined && Object.keys(config.securitySchemes).length > 0;

  if (hasSchemas || hasSecuritySchemes) {
    const components: OpenApiComponents = {};
    if (hasSchemas) {
      components.schemas = componentSchemas;
    }
    if (hasSecuritySchemes) {
      components.securitySchemes = config.securitySchemes;
    }
    document.components = components;
  }

  return document;
}

function toStringArray(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return [''];
}

/**
 * Inspects a NestJS application's registered controllers and route handlers to build
 * a complete **OpenAPI 3.1.0** document.
 */
export class StandardOpenApiBuilder {
  /**
   * Creates an OpenAPI 3.1.0 document from a bootstrapped or initialized `INestApplication`.
   */
  static createDocument(
    app: INestApplication,
    config: OpenApiDocumentConfig,
  ): OpenApiDocument {
    const modulesContainer = app.get(ModulesContainer);
    const metadataScanner = new MetadataScanner();
    const reflector = new Reflector();
    return StandardOpenApiBuilder.createDocumentFromContainer(
      modulesContainer,
      config,
      metadataScanner,
      reflector,
    );
  }

  /**
   * Creates an OpenAPI 3.1.0 document directly from a NestJS `ModulesContainer`.
   * Used internally by `StandardOpenApiModule` during `onApplicationBootstrap`.
   */
  static createDocumentFromContainer(
    modulesContainer: ModulesContainer,
    config: OpenApiDocumentConfig,
    metadataScanner: MetadataScanner = new MetadataScanner(),
    reflector: Reflector = new Reflector(),
  ): OpenApiDocument {
    const routes: ProgrammaticRouteDefinition[] = [];

    for (const moduleRef of modulesContainer.values()) {
      for (const wrapper of moduleRef.controllers.values()) {
        const metatype = wrapper.metatype;
        const instance = wrapper.instance as Record<string, unknown> | undefined;
        if (!metatype || !instance) continue;

        const controllerExcluded = reflector.get<boolean>(STANDARD_API_EXCLUDE, metatype);
        if (controllerExcluded) continue;

        const controllerPathRaw = reflector.get<string | string[]>(PATH_METADATA, metatype);
        const controllerPaths = toStringArray(controllerPathRaw);
        const controllerTags = reflector.get<string[]>(STANDARD_API_TAGS, metatype) ?? [];

        const prototype = Object.getPrototypeOf(instance) as object | null;
        if (!prototype) continue;

        const methodNames = metadataScanner.getAllMethodNames(prototype);

        for (const methodName of methodNames) {
          const handler = (prototype as Record<string, unknown>)[methodName];
          if (typeof handler !== 'function') continue;

          const requestMethod = reflector.get<RequestMethod | undefined>(
            METHOD_METADATA,
            handler,
          );
          if (requestMethod === undefined) continue;

          const methodExcluded = reflector.get<boolean>(STANDARD_API_EXCLUDE, handler);
          if (methodExcluded) continue;

          const httpMethods = requestMethodToHttpMethods(requestMethod);
          if (httpMethods.length === 0) continue;

          const methodPathRaw = reflector.get<string | string[]>(PATH_METADATA, handler);
          const methodPaths = toStringArray(methodPathRaw);

          const methodTags = reflector.get<string[]>(STANDARD_API_TAGS, handler) ?? [];
          const operation = reflector.get<StandardApiOperationOptions | undefined>(
            STANDARD_API_OPERATION,
            handler,
          );
          const body = reflector.get<BodyMetadata | undefined>(STANDARD_API_BODY, handler);
          const queries = reflector.get<QueryMetadata[] | undefined>(STANDARD_API_QUERY, handler);
          const params = reflector.get<ParamMetadata[] | undefined>(STANDARD_API_PARAMS, handler);
          const headers = reflector.get<HeaderMetadata[] | undefined>(
            STANDARD_API_HEADERS,
            handler,
          );
          const responses = reflector.get<ResponseMetadata[] | undefined>(
            STANDARD_API_RESPONSES,
            handler,
          );

          const combinedTags = Array.from(new Set([...controllerTags, ...methodTags]));

          for (const ctrlPath of controllerPaths) {
            for (const mPath of methodPaths) {
              const routePath = normalizePath(ctrlPath, mPath);
              for (const httpMethod of httpMethods) {
                routes.push({
                  method: httpMethod,
                  path: routePath,
                  tags: combinedTags.length > 0 ? combinedTags : undefined,
                  operation,
                  body,
                  queries,
                  params,
                  headers,
                  responses,
                });
              }
            }
          }
        }
      }
    }

    return buildOpenApiDocument(routes, config);
  }
}
