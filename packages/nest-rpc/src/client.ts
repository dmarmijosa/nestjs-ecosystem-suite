import {
  isRouteDefinition,
  type AnyRouteDefinition,
  type ContractDefinition,
  type ContractRouteMap,
  type HttpMethod,
  type InferRouteClientInput,
  type InferRouteOutput,
  type RouteSchema,
} from './contract.js';

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type HasRequiredKeys<T> = {
  [K in keyof T]-?: {} extends Pick<T, K> ? never : K;
}[keyof T] extends never
  ? false
  : true;

export type ClientCallOptions<R extends AnyRouteDefinition> = Simplify<
  InferRouteClientInput<R> & {
    signal?: AbortSignal;
  } & ([RouteSchema<R, 'headers'>] extends [never]
      ? { headers?: Record<string, string> }
      : {})
>;

export type ClientRouteFn<R extends AnyRouteDefinition> =
  HasRequiredKeys<InferRouteClientInput<R>> extends true
    ? (options: ClientCallOptions<R>) => Promise<InferRouteOutput<R>>
    : (options?: ClientCallOptions<R>) => Promise<InferRouteOutput<R>>;

export type NestRpcClient<C extends ContractDefinition> = {
  readonly [K in keyof C]: C[K] extends AnyRouteDefinition
    ? ClientRouteFn<C[K]>
    : C[K] extends ContractRouteMap
      ? {
          readonly [SubK in keyof C[K]]: ClientRouteFn<C[K][SubK]>;
        }
      : never;
};

export interface RpcRequestContext {
  readonly url: string;
  readonly method: HttpMethod;
  readonly init: RequestInit;
  readonly route: AnyRouteDefinition;
}

export interface RpcResponseContext {
  readonly url: string;
  readonly method: HttpMethod;
  readonly response: Response;
  readonly route: AnyRouteDefinition;
}

export interface RpcClientOptions {
  readonly baseUrl: string;
  readonly headers?:
    | Record<string, string>
    | (() => Record<string, string> | Promise<Record<string, string>>);
  readonly fetch?: typeof globalThis.fetch;
  readonly onRequest?: (ctx: RpcRequestContext) => void | Promise<void>;
  readonly onResponse?: (ctx: RpcResponseContext) => void | Promise<void>;
  readonly timeoutMs?: number;
}

export interface RpcClientErrorInit {
  readonly status: number;
  readonly statusText: string;
  readonly body: unknown;
  readonly url: string;
  readonly method: HttpMethod;
  readonly message?: string;
}

/**
 * Error thrown by `createNestClient` when the server responds with a non-2xx HTTP status.
 */
export class RpcClientError extends Error {
  readonly status: number;
  readonly statusText: string;
  readonly body: unknown;
  readonly url: string;
  readonly method: HttpMethod;

  constructor(init: RpcClientErrorInit) {
    const message =
      init.message ??
      `RPC request failed: ${init.method} ${init.url} responded with ${init.status} ${init.statusText}`.trim();
    super(message);
    this.name = 'RpcClientError';
    this.status = init.status;
    this.statusText = init.statusText;
    this.body = init.body;
    this.url = init.url;
    this.method = init.method;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function interpolatePath(
  path: string,
  params: Record<string, unknown> | undefined,
  method: HttpMethod,
): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, (_match, key: string) => {
    const value = params?.[key];
    if (value === undefined || value === null) {
      throw new Error(
        `Missing required path parameter ":${key}" for route ${method} ${path}`,
      );
    }
    return encodeURIComponent(String(value));
  });
}

function buildUrl(
  baseUrl: string,
  route: AnyRouteDefinition,
  params: Record<string, unknown> | undefined,
  query: Record<string, unknown> | undefined,
): string {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const interpolated = interpolatePath(route.path, params, route.method);
  const normalizedPath = interpolated
    ? interpolated.startsWith('/')
      ? interpolated
      : `/${interpolated}`
    : '';

  let url = `${normalizedBase}${normalizedPath}`;

  if (query && typeof query === 'object') {
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) {
        continue;
      }
      if (Array.isArray(value)) {
        for (const item of value) {
          if (item !== undefined) {
            searchParams.append(key, String(item));
          }
        }
      } else {
        searchParams.append(key, String(value));
      }
    }
    const qs = searchParams.toString();
    if (qs) {
      url += url.includes('?') ? `&${qs}` : `?${qs}`;
    }
  }

  return url;
}

function isRawBody(body: unknown): body is BodyInit {
  if (typeof body === 'string') return true;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return true;
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return true;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return true;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return true;
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return true;
  return false;
}

async function parseResponseBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.headers.get('content-length') === '0') {
    return undefined;
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json') || contentType.includes('+json')) {
    const text = await response.text();
    if (!text) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  const text = await response.text();
  return text === '' ? undefined : text;
}

function createCombinedSignal(
  timeoutMs: number | undefined,
  userSignal: AbortSignal | undefined,
): { signal: AbortSignal | undefined; cleanup: () => void } {
  if (timeoutMs === undefined) {
    return { signal: userSignal, cleanup: () => {} };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`RPC request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  let onUserAbort: (() => void) | undefined;

  if (userSignal) {
    if (userSignal.aborted) {
      controller.abort(userSignal.reason);
    } else {
      onUserAbort = () => controller.abort(userSignal.reason);
      userSignal.addEventListener('abort', onUserAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (userSignal && onUserAbort) {
        userSignal.removeEventListener('abort', onUserAbort);
      }
    },
  };
}

function createRouteCaller(route: AnyRouteDefinition, options: RpcClientOptions) {
  const fetchImpl = options.fetch ?? globalThis.fetch;

  return async (callOptions?: {
    params?: Record<string, unknown>;
    query?: Record<string, unknown>;
    body?: unknown;
    headers?: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<unknown> => {
    if (typeof fetchImpl !== 'function') {
      throw new Error(
        'No fetch implementation found. Pass `fetch` in createNestClient options or use Node >= 18 / a browser.',
      );
    }

    const url = buildUrl(options.baseUrl, route, callOptions?.params, callOptions?.query);

    const headers = new Headers();
    const baseHeaders =
      typeof options.headers === 'function' ? await options.headers() : options.headers;
    if (baseHeaders) {
      for (const [k, v] of Object.entries(baseHeaders)) {
        if (v !== undefined) headers.set(k, String(v));
      }
    }
    if (callOptions?.headers) {
      for (const [k, v] of Object.entries(callOptions.headers)) {
        if (v !== undefined) headers.set(k, String(v));
      }
    }

    let requestBody: BodyInit | undefined;
    if (callOptions?.body !== undefined) {
      if (isRawBody(callOptions.body)) {
        requestBody = callOptions.body;
      } else {
        if (!headers.has('content-type')) {
          headers.set('content-type', 'application/json');
        }
        requestBody = JSON.stringify(callOptions.body);
      }
    }

    const { signal, cleanup } = createCombinedSignal(options.timeoutMs, callOptions?.signal);

    const init: RequestInit = {
      method: route.method,
      headers,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      ...(signal !== undefined ? { signal } : {}),
    };

    try {
      if (options.onRequest) {
        await options.onRequest({ url, method: route.method, init, route });
      }

      const response = await fetchImpl(url, init);

      if (options.onResponse) {
        await options.onResponse({ url, method: route.method, response, route });
      }

      const parsedBody = await parseResponseBody(response);

      if (!response.ok) {
        throw new RpcClientError({
          status: response.status,
          statusText: response.statusText,
          body: parsedBody,
          url,
          method: route.method,
        });
      }

      return parsedBody;
    } finally {
      cleanup();
    }
  };
}

/**
 * Creates a zero-codegen, end-to-end type-safe RPC client mirroring the contract shape.
 *
 * Supports both `createNestClient(contract, options)` and `createNestClient({ contract, ...options })`.
 */
export function createNestClient<TContract extends ContractDefinition>(
  contract: TContract,
  options: RpcClientOptions,
): NestRpcClient<TContract>;
export function createNestClient<TContract extends ContractDefinition>(
  options: RpcClientOptions & { readonly contract: TContract },
): NestRpcClient<TContract>;
export function createNestClient<TContract extends ContractDefinition>(
  contractOrOptions: TContract | (RpcClientOptions & { readonly contract: TContract }),
  maybeOptions?: RpcClientOptions,
): NestRpcClient<TContract> {
  const contract: TContract = maybeOptions
    ? (contractOrOptions as TContract)
    : (contractOrOptions as RpcClientOptions & { readonly contract: TContract }).contract;
  const options: RpcClientOptions = maybeOptions
    ? maybeOptions
    : (contractOrOptions as RpcClientOptions);

  const client: Record<string, unknown> = {};

  for (const [key, entry] of Object.entries(contract)) {
    if (isRouteDefinition(entry)) {
      client[key] = createRouteCaller(entry, options);
    } else if (entry && typeof entry === 'object') {
      const namespace: Record<string, unknown> = {};
      for (const [subKey, subEntry] of Object.entries(entry)) {
        if (isRouteDefinition(subEntry)) {
          namespace[subKey] = createRouteCaller(subEntry, options);
        }
      }
      client[key] = Object.freeze(namespace);
    }
  }

  return Object.freeze(client) as NestRpcClient<TContract>;
}
