import type { StandardSchemaV1 } from '@standard-schema/spec';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export type AnyStandardSchema = StandardSchemaV1<any, any>;

export interface RouteConfig {
  readonly method: HttpMethod;
  readonly path: string;
  readonly params?: AnyStandardSchema;
  readonly query?: AnyStandardSchema;
  readonly body?: AnyStandardSchema;
  readonly headers?: AnyStandardSchema;
  readonly response?: AnyStandardSchema;
  readonly summary?: string;
  readonly tags?: readonly string[];
}

export type RouteDefinition<TConfig extends RouteConfig = RouteConfig> = Readonly<TConfig> & {
  readonly __rpcRoute: true;
};

export type AnyRouteDefinition = RouteDefinition<RouteConfig>;

export type ContractRouteMap = {
  readonly [key: string]: AnyRouteDefinition;
};

export type ContractDefinition = {
  readonly [key: string]: AnyRouteDefinition | ContractRouteMap;
};

type Simplify<T> = { [K in keyof T]: T[K] } & {};

export type ExtractSchema<T> = [Exclude<T, undefined>] extends [never]
  ? never
  : Exclude<T, undefined> extends StandardSchemaV1
    ? Exclude<T, undefined>
    : never;

export type RouteSchema<R, K extends string> = K extends keyof R ? ExtractSchema<R[K]> : never;

type ServerField<R, K extends string> = [RouteSchema<R, K>] extends [never]
  ? {}
  : { [P in K]: StandardSchemaV1.InferOutput<RouteSchema<R, K>> };

type ClientField<R, K extends string> = [RouteSchema<R, K>] extends [never]
  ? {}
  : {} extends StandardSchemaV1.InferInput<RouteSchema<R, K>>
    ? { [P in K]?: StandardSchemaV1.InferInput<RouteSchema<R, K>> }
    : { [P in K]: StandardSchemaV1.InferInput<RouteSchema<R, K>> };

/**
 * Inferred validated input received by a NestJS `@RpcHandler` via `@RpcInput()`.
 * Uses each Standard Schema's `Output` type (post-coercion/defaults).
 */
export type InferRouteInput<R extends AnyRouteDefinition> = Simplify<
  ServerField<R, 'params'> &
    ServerField<R, 'query'> &
    ServerField<R, 'body'> &
    ServerField<R, 'headers'>
>;

/**
 * Inferred input passed by callers to `createNestClient`.
 * Uses each Standard Schema's `Input` type (pre-coercion/defaults).
 */
export type InferRouteClientInput<R extends AnyRouteDefinition> = Simplify<
  ClientField<R, 'params'> &
    ClientField<R, 'query'> &
    ClientField<R, 'body'> &
    ClientField<R, 'headers'>
>;

/**
 * Inferred response output of a route. Defaults to `void` when no `response` schema is defined.
 */
export type InferRouteOutput<R extends AnyRouteDefinition> =
  [RouteSchema<R, 'response'>] extends [never]
    ? void
    : StandardSchemaV1.InferOutput<RouteSchema<R, 'response'>>;

/**
 * Inferred input and output types for every route in a contract.
 */
export type InferContract<C extends ContractDefinition> = {
  [K in keyof C]: C[K] extends AnyRouteDefinition
    ? {
        input: InferRouteInput<C[K]>;
        clientInput: InferRouteClientInput<C[K]>;
        output: InferRouteOutput<C[K]>;
      }
    : C[K] extends ContractRouteMap
      ? {
          [SubK in keyof C[K]]: {
            input: InferRouteInput<C[K][SubK]>;
            clientInput: InferRouteClientInput<C[K][SubK]>;
            output: InferRouteOutput<C[K][SubK]>;
          };
        }
      : never;
};

/**
 * Defines a single type-safe RPC route with optional Standard Schema validators.
 */
export function defineRoute<const TConfig extends RouteConfig>(
  config: TConfig,
): RouteDefinition<TConfig> {
  return Object.freeze({
    ...config,
    __rpcRoute: true as const,
  });
}

/**
 * Type guard that checks whether a value is a `RouteDefinition` created by `defineRoute`.
 */
export function isRouteDefinition(value: unknown): value is AnyRouteDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).__rpcRoute === true
  );
}

/**
 * Defines a shareable RPC contract supporting flat routes and 1-level nested namespaces.
 */
export function defineContract<const TContract extends ContractDefinition>(
  contract: TContract,
): TContract {
  return contract;
}

export interface FormattedValidationIssue {
  readonly message: string;
  readonly path?: readonly (string | number)[];
}

export type StandardValidationResult<TOutput> =
  | { readonly success: true; readonly data: TOutput }
  | { readonly success: false; readonly issues: readonly StandardSchemaV1.Issue[] };

/**
 * Validates an unknown value against any Standard Schema v1 validator (sync or async).
 */
export async function validateStandardSchema<TSchema extends StandardSchemaV1>(
  schema: TSchema,
  value: unknown,
): Promise<StandardValidationResult<StandardSchemaV1.InferOutput<TSchema>>> {
  let result = schema['~standard'].validate(value);
  if (result instanceof Promise) {
    result = await result;
  }

  if (result.issues) {
    return {
      success: false,
      issues: result.issues,
    };
  }

  return {
    success: true,
    data: result.value,
  };
}

/**
 * Normalizes Standard Schema issues into JSON-serializable objects.
 */
export function formatStandardIssues(
  issues: readonly StandardSchemaV1.Issue[],
): FormattedValidationIssue[] {
  return issues.map((issue) => {
    if (!issue.path || issue.path.length === 0) {
      return { message: issue.message };
    }
    const normalizedPath = issue.path.map((segment) => {
      const key =
        typeof segment === 'object' && segment !== null && 'key' in segment
          ? segment.key
          : segment;
      return typeof key === 'number' ? key : String(key);
    });
    return {
      message: issue.message,
      path: normalizedPath,
    };
  });
}
