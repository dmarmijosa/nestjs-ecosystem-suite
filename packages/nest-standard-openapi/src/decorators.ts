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
import type {
  BodyMetadata,
  HeaderMetadata,
  ParamMetadata,
  QueryMetadata,
  ResponseMetadata,
  SchemaInput,
  StandardApiBodyOptions,
  StandardApiHeaderOptions,
  StandardApiOperationOptions,
  StandardApiParamOptions,
  StandardApiQueryOptions,
  StandardApiResponseOptions,
} from './types.js';

function getReflectTarget(target: object, descriptor?: PropertyDescriptor): object {
  return descriptor?.value ?? target;
}

/**
 * Assigns OpenAPI tags to a controller class or individual route handler method.
 * Can be applied multiple times; tags are deduplicated while preserving source order.
 */
export function StandardApiTags(...tags: string[]): ClassDecorator & MethodDecorator {
  return (
    target: object,
    _propertyKey?: string | symbol,
    descriptor?: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    const existing: string[] = Reflect.getMetadata(STANDARD_API_TAGS, metaTarget) ?? [];
    const merged = Array.from(new Set([...tags, ...existing]));
    Reflect.defineMetadata(STANDARD_API_TAGS, merged, metaTarget);
  };
}

/**
 * Configures OpenAPI operation metadata (`summary`, `description`, `operationId`,
 * `deprecated`, `security`, `tags`) for a route handler.
 */
export function StandardApiOperation(options: StandardApiOperationOptions): MethodDecorator {
  return (
    target: object,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    const existing: StandardApiOperationOptions =
      Reflect.getMetadata(STANDARD_API_OPERATION, metaTarget) ?? {};
    Reflect.defineMetadata(STANDARD_API_OPERATION, { ...existing, ...options }, metaTarget);
  };
}

/**
 * Declares the request body schema for a route handler using any Standard Schema
 * (`StandardJSONSchemaV1` / `StandardSchemaV1`) or plain JSON Schema.
 */
export function StandardApiBody(
  schema: SchemaInput,
  options?: StandardApiBodyOptions,
): MethodDecorator {
  return (
    target: object,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    const metadata: BodyMetadata = { schema, options };
    Reflect.defineMetadata(STANDARD_API_BODY, metadata, metaTarget);
  };
}

/**
 * Declares query parameters for a route handler from an object Standard Schema
 * (each property is expanded into an OpenAPI `in: 'query'` parameter).
 * Repeatable.
 */
export function StandardApiQuery(
  schema: SchemaInput,
  options?: StandardApiQueryOptions,
): MethodDecorator {
  return (
    target: object,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    const existing: QueryMetadata[] = Reflect.getMetadata(STANDARD_API_QUERY, metaTarget) ?? [];
    Reflect.defineMetadata(STANDARD_API_QUERY, [{ schema, options }, ...existing], metaTarget);
  };
}

/**
 * Declares a path parameter (`in: 'path'`, `required: true`) for a route handler.
 * Repeatable.
 */
export function StandardApiParam(
  name: string,
  schema: SchemaInput,
  options?: StandardApiParamOptions,
): MethodDecorator {
  return (
    target: object,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    const existing: ParamMetadata[] = Reflect.getMetadata(STANDARD_API_PARAMS, metaTarget) ?? [];
    Reflect.defineMetadata(
      STANDARD_API_PARAMS,
      [{ name, schema, options }, ...existing],
      metaTarget,
    );
  };
}

/**
 * Declares a request header parameter (`in: 'header'`) for a route handler.
 * Repeatable.
 */
export function StandardApiHeader(
  name: string,
  schema: SchemaInput,
  options?: StandardApiHeaderOptions,
): MethodDecorator {
  return (
    target: object,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    const existing: HeaderMetadata[] = Reflect.getMetadata(STANDARD_API_HEADERS, metaTarget) ?? [];
    Reflect.defineMetadata(
      STANDARD_API_HEADERS,
      [{ name, schema, options }, ...existing],
      metaTarget,
    );
  };
}

/**
 * Declares a response for a given HTTP status code (e.g. `200`, `201`, `400`, `404`, `'default'`).
 * Repeatable.
 */
export function StandardApiResponse(
  status: number | string,
  schema?: SchemaInput,
  options?: StandardApiResponseOptions,
): MethodDecorator {
  return (
    target: object,
    _propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    const existing: ResponseMetadata[] =
      Reflect.getMetadata(STANDARD_API_RESPONSES, metaTarget) ?? [];
    Reflect.defineMetadata(
      STANDARD_API_RESPONSES,
      [{ status: String(status), schema, options }, ...existing],
      metaTarget,
    );
  };
}

/**
 * Excludes a controller class or individual route handler from the generated OpenAPI document.
 */
export function StandardApiExclude(): ClassDecorator & MethodDecorator {
  return (
    target: object,
    _propertyKey?: string | symbol,
    descriptor?: PropertyDescriptor,
  ): void => {
    const metaTarget = getReflectTarget(target, descriptor);
    Reflect.defineMetadata(STANDARD_API_EXCLUDE, true, metaTarget);
  };
}
