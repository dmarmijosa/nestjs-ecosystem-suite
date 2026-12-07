<p align="center">
  <img src="https://raw.githubusercontent.com/dmarmijosa/nestjs-ecosystem-suite/main/.github/assets/nest-rpc-banner.png" alt="@dmarmijosa/nest-rpc — End-to-end type-safe RPC contracts & fetch client" width="100%" />
</p>

<h1 align="center">@dmarmijosa/nest-rpc</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/@dmarmijosa/nest-rpc"><img src="https://img.shields.io/npm/v/@dmarmijosa/nest-rpc?style=flat-square&color=cb3837&logo=npm" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@dmarmijosa/nest-rpc"><img src="https://img.shields.io/npm/dm/@dmarmijosa/nest-rpc?style=flat-square" alt="npm downloads" /></a>
  <a href="https://www.npmjs.com/package/@dmarmijosa/nest-rpc"><img src="https://img.shields.io/npm/types/@dmarmijosa/nest-rpc?style=flat-square" alt="types" /></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/@dmarmijosa/nest-rpc?style=flat-square&logo=node.js&logoColor=white" alt="node" /></a>
  <a href="https://nestjs.com"><img src="https://img.shields.io/badge/NestJS-v11%20%7C%20v12-E0234E?style=flat-square&logo=nestjs" alt="NestJS v11 | v12" /></a>
  <a href="https://standardschema.dev"><img src="https://img.shields.io/badge/Standard%20Schema-v1-4B32C3?style=flat-square" alt="Standard Schema" /></a>
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/blob/main/packages/nest-rpc/LICENSE"><img src="https://img.shields.io/npm/l/@dmarmijosa/nest-rpc?style=flat-square" alt="license" /></a>
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/tree/main/packages/nest-rpc">Source</a> ·
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/blob/main/packages/nest-rpc/CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/issues">Report a bug</a>
</p>

**Zero-codegen, end-to-end type-safe RPC contracts and fetch client for NestJS v11/v12 powered by [Standard Schema v1](https://standardschema.dev).**

Define your HTTP contract once using **Zod v4**, **Valibot**, **ArkType**, or any Standard Schema v1 library. Bind it directly to NestJS controllers with automatic request/response validation, and call it from any frontend or microservice with full TypeScript autocomplete — no OpenAPI codegen, no DTO boilerplate, no `class-validator`.

---

## Table of contents

- [Features](#features)
- [Installation](#installation)
- [Quick Start](#quick-start)
- [Error Handling](#error-handling)
- [API Reference](#api-reference)
- [Compatibility](#compatibility)
- [Related packages](#related-packages)
- [Author & support](#author--support)
- [License](#license)

---

## Features

- **Zero codegen**: Share a single TypeScript contract between your NestJS server and frontend/client apps.
- **Standard Schema v1 native**: Works out of the box with **Zod v4**, **Valibot**, **ArkType**, and custom sync/async Standard Schemas.
- **Zero-dependency client subpath**: Import `@dmarmijosa/nest-rpc/client` in browsers, React, Next.js, Angular, Vue, or edge runtimes with **zero `@nestjs/*` imports**.
- **Automatic NestJS validation**: `@RpcHandler` validates `params`, `query`, `headers`, and `body`, returning structured HTTP `400` errors (`RpcValidationError`) and injecting strongly-typed validated data via `@RpcInput()`.
- **Optional response validation**: Enable `RpcModule.forRoot({ validateResponses: true })` to enforce response schemas in development or strict mode.
- **Production-ready fetch client**: Path `:param` interpolation, query string serialization, dynamic/async headers, `onRequest`/`onResponse` hooks, `timeoutMs`, `AbortSignal`, and typed `RpcClientError`.
- **Dual ESM + CJS**: Ships native `.mjs`/`.d.ts` and `.cjs`/`.d.cts` builds for Node 20+ and modern bundlers.

---

## Installation

### Server (NestJS v11 / v12)

```bash
npm install @dmarmijosa/nest-rpc zod
# or with Valibot:
npm install @dmarmijosa/nest-rpc valibot
```

### Client-only (Browser / React / Next.js / Angular / Microservice)

```bash
npm install @dmarmijosa/nest-rpc
```

> `@nestjs/common`, `@nestjs/core`, and `rxjs` are marked as **optional peer dependencies**, so client-only projects never need NestJS installed.

---

## Quick Start

### 1. Define a shared contract (with Zod v4 or Valibot)

```ts
// shared/contract.ts
import { defineContract, defineRoute } from '@dmarmijosa/nest-rpc/client';
import { z } from 'zod';
import * as v from 'valibot';

export const apiContract = defineContract({
  health: defineRoute({
    method: 'GET',
    path: '/health',
    response: z.object({ ok: z.boolean() }),
  }),

  users: {
    list: defineRoute({
      method: 'GET',
      path: '/users',
      query: z.object({
        page: z.coerce.number().int().min(1).default(1),
        search: z.string().optional(),
      }),
      response: z.array(z.object({ id: z.string(), name: z.string() })),
    }),

    get: defineRoute({
      method: 'GET',
      path: '/users/:id',
      params: z.object({ id: z.string().min(1) }),
      response: z.object({ id: z.string(), name: z.string(), email: z.string() }),
    }),

    // Mix and match with Valibot in the same contract!
    create: defineRoute({
      method: 'POST',
      path: '/users',
      body: v.object({
        name: v.pipe(v.string(), v.minLength(2)),
        email: v.pipe(v.string(), v.email()),
      }),
      response: v.object({
        id: v.string(),
        name: v.string(),
        email: v.string(),
      }),
    }),
  },
});
```

### 2. Implement the NestJS controller

```ts
// server/users.controller.ts
import {
  RpcController,
  RpcHandler,
  RpcInput,
  type InferRouteInput,
  type InferRouteOutput,
} from '@dmarmijosa/nest-rpc';
import { apiContract } from '../shared/contract';

@RpcController()
export class UsersController {
  @RpcHandler(apiContract.health)
  health(): InferRouteOutput<typeof apiContract.health> {
    return { ok: true };
  }

  @RpcHandler(apiContract.users.list)
  list(
    @RpcInput() input: InferRouteInput<typeof apiContract.users.list>,
  ): InferRouteOutput<typeof apiContract.users.list> {
    // input.query.page is already coerced to `number` with default `1`!
    return [{ id: '1', name: `Page ${input.query.page}` }];
  }

  @RpcHandler(apiContract.users.get)
  get(
    @RpcInput() input: InferRouteInput<typeof apiContract.users.get>,
  ): InferRouteOutput<typeof apiContract.users.get> {
    return {
      id: input.params.id,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
    };
  }

  @RpcHandler(apiContract.users.create)
  create(
    @RpcInput() input: InferRouteInput<typeof apiContract.users.create>,
  ): InferRouteOutput<typeof apiContract.users.create> {
    return { id: 'usr_1', ...input.body };
  }
}
```

Optionally enable response validation in your `AppModule`:

```ts
import { Module } from '@nestjs/common';
import { RpcModule } from '@dmarmijosa/nest-rpc';
import { UsersController } from './users.controller';

@Module({
  imports: [
    RpcModule.forRoot({
      validateResponses: process.env.NODE_ENV !== 'production',
    }),
  ],
  controllers: [UsersController],
})
export class AppModule {}
```

### 3. Call the API from any client

```ts
// client/api.ts
import { createNestClient, RpcClientError } from '@dmarmijosa/nest-rpc/client';
import { apiContract } from '../shared/contract';

const client = createNestClient(apiContract, {
  baseUrl: 'https://api.example.com',
  headers: async () => ({
    Authorization: `Bearer ${await getAccessToken()}`,
  }),
  timeoutMs: 10_000,
});

// Fully typed — no arguments required when a route has no required inputs
const status = await client.health(); // { ok: boolean }

// Path params, query params, body, and return type are all inferred
const user = await client.users.get({ params: { id: '42' } });
const created = await client.users.create({
  body: { name: 'Grace Hopper', email: 'grace@example.com' },
});
```

---

## Error Handling

### Server Validation Errors (HTTP 400)

When `params`, `query`, `headers`, or `body` fail Standard Schema validation, `@RpcHandler` responds with HTTP `400`:

```json
{
  "statusCode": 400,
  "error": "RpcValidationError",
  "target": "body",
  "issues": [
    {
      "message": "Invalid email address",
      "path": ["email"]
    }
  ]
}
```

### Client Errors (`RpcClientError`)

Any non-2xx response throws an `RpcClientError` with structured HTTP metadata:

```ts
import { RpcClientError } from '@dmarmijosa/nest-rpc/client';

try {
  await client.users.create({ body: { name: 'A', email: 'not-an-email' } });
} catch (err) {
  if (err instanceof RpcClientError) {
    console.error(err.status);     // 400
    console.error(err.statusText); // "Bad Request"
    console.error(err.method);     // "POST"
    console.error(err.url);        // "https://api.example.com/users"
    console.error(err.body);       // { statusCode: 400, error: "RpcValidationError", ... }
  }
}
```

---

## API Reference

### Contract & Types (`@dmarmijosa/nest-rpc` and `@dmarmijosa/nest-rpc/client`)

| Export | Description |
| --- | --- |
| `defineRoute(config)` | Defines a route with `method`, `path`, and optional `params`, `query`, `body`, `headers`, `response`, `summary`, `tags`. |
| `defineContract(routes)` | Defines a flat or 1-level nested contract of route definitions. |
| `validateStandardSchema(schema, value)` | Runs sync or async Standard Schema v1 validation and returns `{ success: true, data }` or `{ success: false, issues }`. |
| `formatStandardIssues(issues)` | Normalizes Standard Schema issues into JSON-serializable `{ message, path }` objects. |
| `InferRouteInput<R>` | Server-side validated input type (`params`, `query`, `body`, `headers` using schema `Output` types). |
| `InferRouteClientInput<R>` | Client-side call input type (using schema `Input` types). |
| `InferRouteOutput<R>` | Inferred response type (`void` when no `response` schema is provided). |
| `InferContract<C>` | Maps every route in a contract to `{ input, clientInput, output }`. |

### Server (`@dmarmijosa/nest-rpc`)

| Export | Description |
| --- | --- |
| `@RpcController(prefix?)` | Wraps NestJS `@Controller(prefix)`. |
| `@RpcHandler(routeDef)` | Registers the HTTP method & path decorator, attaches route metadata, and enables `RpcValidationInterceptor`. |
| `@RpcInput(target?)` | Injects the validated `{ params, query, body, headers }` object (or a single slice such as `@RpcInput('body')`). |
| `RpcModule.forRoot(options)` | Optional global module (`{ validateResponses?: boolean, isGlobal?: boolean }`). |
| `RpcValidationInterceptor` | NestJS interceptor executing Standard Schema validation. |

### Client (`@dmarmijosa/nest-rpc` and `@dmarmijosa/nest-rpc/client`)

| Export | Description |
| --- | --- |
| `createNestClient(contract, options)` | Builds a strongly-typed RPC client matching the contract shape. |
| `RpcClientError` | Typed error thrown on non-2xx responses (`status`, `statusText`, `body`, `url`, `method`). |

#### `RpcClientOptions`

| Option | Type | Description |
| --- | --- | --- |
| `baseUrl` | `string` | Base URL of the NestJS server (supports path prefixes such as `https://api.example.com/v1`). |
| `headers` | `Record<string, string> \| (() => ...)` | Static or async default headers sent with every request. |
| `fetch` | `typeof fetch` | Custom `fetch` implementation (defaults to `globalThis.fetch`). |
| `onRequest` | `(ctx) => void \| Promise<void>` | Hook invoked before each request. |
| `onResponse` | `(ctx) => void \| Promise<void>` | Hook invoked after each response. |
| `timeoutMs` | `number` | Per-request timeout in milliseconds (combines cleanly with per-call `signal`). |

---

## Compatibility

- **NestJS**: `v11.x` and `v12.x`
- **Node.js**: `>= 20.0.0`
- **Schema Libraries**: Any [Standard Schema v1](https://standardschema.dev) library (Zod v4+, Valibot v1+, ArkType v2+)
- **Module Formats**: ESM (`.mjs`) and CommonJS (`.cjs`)

---

## Related packages

`@dmarmijosa/nest-rpc` is part of the **[NestJS Ecosystem Suite](https://github.com/dmarmijosa/nestjs-ecosystem-suite)**, a set of small, focused libraries for modern NestJS that work well together:

| Package | What it does |
| --- | --- |
| [`@dmarmijosa/nest-standard-openapi`](https://www.npmjs.com/package/@dmarmijosa/nest-standard-openapi) | OpenAPI 3.1 + Scalar docs from Standard Schema |
| [`@dmarmijosa/nest-ai-guardrails`](https://www.npmjs.com/package/@dmarmijosa/nest-ai-guardrails) | PII redaction, prompt-injection defense, budgets & semantic cache |

## Author & support

Built and maintained by **Danny Armijos** — Senior Full Stack Developer (Angular · NestJS).

- Website: [danny-armijos.com](https://danny-armijos.com)
- LinkedIn: [linkedin.com/in/dmarmijosa](https://www.linkedin.com/in/dmarmijosa)
- GitHub: [@dmarmijosa](https://github.com/dmarmijosa)

Found a bug or have an idea? [Open an issue](https://github.com/dmarmijosa/nestjs-ecosystem-suite/issues). If this package saves you time, a ⭐ on [GitHub](https://github.com/dmarmijosa/nestjs-ecosystem-suite) helps others find it.

## License

[MIT](https://github.com/dmarmijosa/nestjs-ecosystem-suite/blob/main/packages/nest-rpc/LICENSE) © [Danny Armijos](https://danny-armijos.com)
