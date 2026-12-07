import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  InternalServerErrorException,
  Module,
  Optional,
  Patch,
  Post,
  Put,
  SetMetadata,
  UseInterceptors,
  applyDecorators,
  createParamDecorator,
  type CallHandler,
  type DynamicModule,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { from, type Observable } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import {
  formatStandardIssues,
  validateStandardSchema,
  type AnyRouteDefinition,
  type FormattedValidationIssue,
  type HttpMethod,
} from './contract.js';

export const RPC_ROUTE_METADATA = Symbol.for('nest-rpc:route');
export const RPC_INPUT_REQUEST_KEY = Symbol.for('nest-rpc:input');
export const RPC_MODULE_OPTIONS = Symbol.for('nest-rpc:module-options');

export type RpcValidationTarget = 'params' | 'query' | 'headers' | 'body' | 'response';

export interface RpcValidationErrorResponse {
  readonly statusCode: 400;
  readonly error: 'RpcValidationError';
  readonly target: Exclude<RpcValidationTarget, 'response'>;
  readonly issues: readonly FormattedValidationIssue[];
}

export interface RpcResponseValidationErrorResponse {
  readonly statusCode: 500;
  readonly error: 'RpcResponseValidationError';
  readonly target: 'response';
  readonly issues: readonly FormattedValidationIssue[];
}

export interface RpcModuleOptions {
  /**
   * When true, validates controller return values against the route's `response`
   * Standard Schema and throws HTTP 500 on mismatch. Defaults to `false`.
   */
  readonly validateResponses?: boolean;
  /**
   * Registers the module globally so all controllers share the configuration.
   * Defaults to `true`.
   */
  readonly isGlobal?: boolean;
}

export interface RpcValidatedInput {
  params?: unknown;
  query?: unknown;
  headers?: unknown;
  body?: unknown;
}

/**
 * Optional configuration module for `@dmarmijosa/nest-rpc`.
 */
@Module({})
export class RpcModule {
  static forRoot(options: RpcModuleOptions = {}): DynamicModule {
    return {
      module: RpcModule,
      global: options.isGlobal ?? true,
      providers: [
        {
          provide: RPC_MODULE_OPTIONS,
          useValue: options,
        },
      ],
      exports: [RPC_MODULE_OPTIONS],
    };
  }
}

/**
 * Marks a NestJS controller as an RPC controller. Wraps `@Controller(prefix)`.
 */
export function RpcController(prefix?: string | string[]): ClassDecorator {
  return prefix !== undefined ? Controller(prefix) : Controller();
}

function getHttpMethodDecorator(method: HttpMethod, path: string): MethodDecorator {
  switch (method) {
    case 'GET':
      return Get(path);
    case 'POST':
      return Post(path);
    case 'PUT':
      return Put(path);
    case 'PATCH':
      return Patch(path);
    case 'DELETE':
      return Delete(path);
  }
}

/**
 * NestJS interceptor that validates incoming `params`, `query`, `headers`, and `body`
 * against the route's Standard Schemas and optionally validates the outgoing response.
 */
@Injectable()
export class RpcValidationInterceptor implements NestInterceptor {
  constructor(
    @Optional()
    @Inject(RPC_MODULE_OPTIONS)
    private readonly options?: RpcModuleOptions,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const routeDef = Reflect.getMetadata(
      RPC_ROUTE_METADATA,
      context.getHandler(),
    ) as AnyRouteDefinition | undefined;

    if (!routeDef) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<Record<string | symbol, unknown>>();

    return from(this.validateRequest(routeDef, request)).pipe(
      switchMap(() => {
        const handler$ = next.handle();
        if (this.options?.validateResponses && routeDef.response) {
          const responseSchema = routeDef.response;
          return handler$.pipe(
            switchMap(async (data) => {
              const result = await validateStandardSchema(responseSchema, data);
              if (!result.success) {
                const payload: RpcResponseValidationErrorResponse = {
                  statusCode: 500,
                  error: 'RpcResponseValidationError',
                  target: 'response',
                  issues: formatStandardIssues(result.issues),
                };
                throw new InternalServerErrorException(payload);
              }
              return result.data;
            }),
          );
        }
        return handler$;
      }),
    );
  }

  private async validateRequest(
    routeDef: AnyRouteDefinition,
    request: Record<string | symbol, unknown>,
  ): Promise<void> {
    const validated: RpcValidatedInput = {};

    const targets = [
      { key: 'params', schema: routeDef.params, raw: request.params },
      { key: 'query', schema: routeDef.query, raw: request.query },
      { key: 'headers', schema: routeDef.headers, raw: request.headers },
      { key: 'body', schema: routeDef.body, raw: request.body },
    ] as const;

    for (const { key, schema, raw } of targets) {
      if (!schema) {
        continue;
      }

      const result = await validateStandardSchema(schema, raw);
      if (!result.success) {
        const payload: RpcValidationErrorResponse = {
          statusCode: 400,
          error: 'RpcValidationError',
          target: key,
          issues: formatStandardIssues(result.issues),
        };
        throw new BadRequestException(payload);
      }

      validated[key] = result.data;
    }

    request[RPC_INPUT_REQUEST_KEY] = validated;
  }
}

/**
 * Binds a NestJS controller method to an RPC route definition, applying the HTTP
 * method decorator, storing route metadata, and enabling Standard Schema validation.
 */
export function RpcHandler(routeDef: AnyRouteDefinition): MethodDecorator {
  return applyDecorators(
    getHttpMethodDecorator(routeDef.method, routeDef.path),
    SetMetadata(RPC_ROUTE_METADATA, routeDef),
    UseInterceptors(RpcValidationInterceptor),
  );
}

/**
 * Injects the validated `{ params, query, body, headers }` object (or a single slice
 * when a target key is provided) into a `@RpcHandler` method.
 */
export const RpcInput = createParamDecorator(
  (target: keyof RpcValidatedInput | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest<Record<string | symbol, unknown>>();
    const validated = (request[RPC_INPUT_REQUEST_KEY] as RpcValidatedInput | undefined) ?? {};
    return target ? validated[target] : validated;
  },
);
