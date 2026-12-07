<p align="center">
  <img src="https://raw.githubusercontent.com/dmarmijosa/nestjs-ecosystem-suite/main/.github/assets/nest-standard-openapi-banner.png" alt="@dmarmijosa/nest-standard-openapi — OpenAPI 3.1 + Scalar docs from Standard Schema" width="100%" />
</p>

<h1 align="center">@dmarmijosa/nest-standard-openapi</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/@dmarmijosa/nest-standard-openapi"><img src="https://img.shields.io/npm/v/@dmarmijosa/nest-standard-openapi?style=flat-square&color=cb3837&logo=npm" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@dmarmijosa/nest-standard-openapi"><img src="https://img.shields.io/npm/dm/@dmarmijosa/nest-standard-openapi?style=flat-square" alt="npm downloads" /></a>
  <a href="https://www.npmjs.com/package/@dmarmijosa/nest-standard-openapi"><img src="https://img.shields.io/npm/types/@dmarmijosa/nest-standard-openapi?style=flat-square" alt="types" /></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/@dmarmijosa/nest-standard-openapi?style=flat-square&logo=node.js&logoColor=white" alt="node" /></a>
  <a href="https://nestjs.com"><img src="https://img.shields.io/badge/NestJS-v11%20%7C%20v12-E0234E?style=flat-square&logo=nestjs" alt="NestJS v11 | v12" /></a>
  <a href="https://spec.openapis.org/oas/v3.1.0"><img src="https://img.shields.io/badge/OpenAPI-3.1-6BA539?style=flat-square&logo=openapiinitiative&logoColor=white" alt="OpenAPI 3.1" /></a>
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/blob/main/packages/nest-standard-openapi/LICENSE"><img src="https://img.shields.io/npm/l/@dmarmijosa/nest-standard-openapi?style=flat-square" alt="license" /></a>
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#quick-start-zod-v4">Quick start</a> ·
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/tree/main/packages/nest-standard-openapi">Source</a> ·
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/blob/main/packages/nest-standard-openapi/CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/dmarmijosa/nestjs-ecosystem-suite/issues">Report a bug</a>
</p>

Universal **Standard Schema ↔ OpenAPI 3.1 + Scalar API Reference UI** bridge for **NestJS v11 / v12** — with **zero DTO classes**, zero `class-validator`, and zero `class-transformer` boilerplate.

Works out of the box with **Zod v4+**, **ArkType**, or any library implementing [`StandardJSONSchemaV1`](https://standardschema.dev/json-schema) — plus graceful fallback and pluggable converters for **Valibot** and plain **JSON Schema**.

---

## Table of contents

- [Why @dmarmijosa/nest-standard-openapi?](#why-dmarmijosanest-standard-openapi)
- [Installation](#installation)
- [Quick Start (Zod v4)](#quick-start-zod-v4)
- [Using with Valibot (or custom Standard Schema libraries)](#using-with-valibot-or-custom-standard-schema-libraries)
- [Decorators Reference](#decorators-reference)
- [Schema Helpers & Programmatic API](#schema-helpers--programmatic-api)
- [Scalar UI Options](#scalar-ui-options)
- [Compatibility](#compatibility)
- [Related packages](#related-packages)
- [Author & support](#author--support)
- [License](#license)

---

## Why `@dmarmijosa/nest-standard-openapi`?

- **Zero DTO class boilerplate** — use the exact same Zod / ArkType / Standard Schema definitions you already validate with.
- **Native OpenAPI 3.1.0 (JSON Schema Draft 2020-12)** — modern OpenAPI 3.1 output with `$ref` component deduplication via `withOpenApiMeta` or `registerSchema`.
- **Built-in Scalar API Reference UI** — mounts `GET /docs` (beautiful modern API reference with themes & dark mode) and `GET /openapi.json` automatically via NestJS `HttpAdapterHost` (Express & Fastify compatible).
- **Universal Standard Schema** — supports `StandardJSONSchemaV1` (`~standard.jsonSchema.input / output`), custom `fallbackConverter` hooks (e.g. `@valibot/to-json-schema`), and plain JSON Schema objects.
- **Dual ESM + CJS, strict TypeScript, lightweight** — only `@standard-schema/spec` as a runtime dependency.

---

## Installation

```bash
npm install @dmarmijosa/nest-standard-openapi zod
# or
pnpm add @dmarmijosa/nest-standard-openapi zod
```

> **Peer dependencies:** `@nestjs/common` (`^11.0.0 || ^12.0.0`), `@nestjs/core` (`^11.0.0 || ^12.0.0`), `rxjs` (`^7.8.0`).

---

## Quick Start (Zod v4)

### 1. Define your schemas & decorate your NestJS controller

```ts
import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  StandardApiBody,
  StandardApiHeader,
  StandardApiOperation,
  StandardApiParam,
  StandardApiQuery,
  StandardApiResponse,
  StandardApiTags,
  withOpenApiMeta,
} from '@dmarmijosa/nest-standard-openapi';

const UserSchema = withOpenApiMeta(
  z.object({
    id: z.string().uuid(),
    email: z.string().email(),
    name: z.string(),
  }),
  { id: 'User', description: 'A registered user' },
);

const CreateUserSchema = withOpenApiMeta(
  z.object({
    email: z.string().email(),
    name: z.string().min(2),
  }),
  { id: 'CreateUserInput' },
);

const ListUsersQuerySchema = z.object({
  page: z.number().int().min(1).optional(),
  limit: z.number().int().max(100).optional(),
  search: z.string().describe('Filter by name or email').optional(),
});

@StandardApiTags('Users')
@Controller('users')
export class UsersController {
  @Get()
  @StandardApiOperation({ summary: 'List users' })
  @StandardApiQuery(ListUsersQuerySchema)
  @StandardApiHeader('x-request-id', z.string().uuid(), { required: false })
  @StandardApiResponse(200, z.array(UserSchema), { description: 'List of users' })
  list(@Query() query: Record<string, unknown>) {
    return [];
  }

  @Get(':id')
  @StandardApiOperation({ summary: 'Get user by ID' })
  @StandardApiParam('id', z.string().uuid(), { description: 'User UUID' })
  @StandardApiResponse(200, UserSchema)
  @StandardApiResponse(404, z.object({ message: z.string() }), { description: 'Not found' })
  findOne(@Param('id') id: string) {
    return { id, email: 'ada@example.com', name: 'Ada' };
  }

  @Post()
  @StandardApiOperation({ summary: 'Create a user', security: [{ bearerAuth: [] }] })
  @StandardApiBody(CreateUserSchema, {
    example: { email: 'ada@example.com', name: 'Ada Lovelace' },
  })
  @StandardApiResponse(201, UserSchema, { description: 'User created' })
  create(@Body() body: unknown) {
    return body;
  }
}
```

### 2. Register `StandardOpenApiModule.forRoot(...)`

```ts
import { Module } from '@nestjs/common';
import { StandardOpenApiModule } from '@dmarmijosa/nest-standard-openapi';
import { UsersController } from './users.controller';

@Module({
  imports: [
    StandardOpenApiModule.forRoot({
      title: 'Users API',
      version: '1.0.0',
      description: 'NestJS API documented via Standard Schema',
      servers: [{ url: 'http://localhost:3000', description: 'Local' }],
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      docsPath: '/docs',
      jsonPath: '/openapi.json',
      scalar: {
        theme: 'purple',
        layout: 'modern',
        darkMode: true,
      },
      enabled: process.env.NODE_ENV !== 'production',
    }),
  ],
  controllers: [UsersController],
})
export class AppModule {}
```

Start your NestJS app and open:
- **Scalar API Reference UI:** `http://localhost:3000/docs`
- **OpenAPI 3.1.0 JSON:** `http://localhost:3000/openapi.json`

---

## Using with Valibot (or custom Standard Schema libraries)

Zod v4+ and ArkType implement `StandardJSONSchemaV1` natively. For libraries like Valibot (`StandardSchemaV1` without built-in `~standard.jsonSchema`), pass a `fallbackConverter` (for example wrapping `@valibot/to-json-schema`) or set `strict: false`:

```ts
import { toJsonSchema } from '@valibot/to-json-schema';

StandardOpenApiModule.forRoot({
  title: 'Valibot API',
  version: '1.0.0',
  fallbackConverter: (schema) => {
    if (schema['~standard'].vendor === 'valibot') {
      return toJsonSchema(schema as any);
    }
    return undefined;
  },
});
```

---

## Decorators Reference

| Decorator | Target | Description |
| --- | --- | --- |
| `@StandardApiTags(...tags)` | Class / Method | Assigns OpenAPI tags to a controller or route handler. |
| `@StandardApiOperation(options)` | Method | Sets `summary`, `description`, `operationId`, `deprecated`, `security`, `tags`. |
| `@StandardApiBody(schema, options?)` | Method | Declares `requestBody` schema, `description`, `required`, `contentType`, `example`. |
| `@StandardApiQuery(schema, options?)` | Method | Expands an object schema's properties into OpenAPI `in: 'query'` parameters. Repeatable. |
| `@StandardApiParam(name, schema, options?)` | Method | Declares an `in: 'path'` (`required: true`) parameter. Repeatable. |
| `@StandardApiHeader(name, schema, options?)` | Method | Declares an `in: 'header'` parameter. Repeatable. |
| `@StandardApiResponse(status, schema?, options?)` | Method | Declares a response for an HTTP status code (`200`, `201`, `400`, `404`, `'default'`). Repeatable. |
| `@StandardApiExclude()` | Class / Method | Excludes a controller or route handler from the generated OpenAPI document. |

---

## Schema Helpers & Programmatic API

- `toOpenApiSchema(schema, options?)` — converts any `StandardJSONSchemaV1`, `StandardSchemaV1`, or plain JSON Schema into an OpenAPI 3.1 JSON Schema.
- `withOpenApiMeta(schema, { id?, title?, description?, example?, examples?, deprecated? })` — attaches OpenAPI metadata without mutating the schema. Setting `id` registers it as a reusable `$ref` under `components.schemas`.
- `registerSchema(name, schema)` — registers a named schema globally and attaches `{ id: name }`.
- `StandardOpenApiBuilder.createDocument(app, config)` — generates the OpenAPI 3.1.0 document from any `INestApplication`.
- `buildOpenApiDocument(routes, config)` — generates an OpenAPI 3.1.0 document programmatically without booting NestJS.
- `StandardOpenApiService` — injectable service exposing `getDocument()` at runtime.
- `renderScalarHtml(options)` — renders the standalone Scalar API Reference HTML page.

---

## Scalar UI Options

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `theme` | `ScalarTheme` | `undefined` | Built-in Scalar theme (`'default'`, `'purple'`, `'moon'`, `'deepSpace'`, `'saturn'`, `'kepler'`, etc.). |
| `layout` | `'modern' \| 'classic'` | `'modern'` | Scalar reference layout. |
| `darkMode` | `boolean` | `undefined` | Enable or disable dark mode by default. |
| `hideModels` | `boolean` | `undefined` | Hide the schema models section. |
| `hideDownloadButton` | `boolean` | `undefined` | Hide the OpenAPI JSON download button. |
| `cdnUrl` | `string` | jsDelivr `@scalar/api-reference` | Custom CDN or self-hosted Scalar bundle URL. |
| `title` | `string` | OpenAPI `info.title` | Custom HTML `<title>`. |
| `favicon` | `string` | `undefined` | Optional favicon URL. |
| `customCss` | `string` | `undefined` | Custom CSS injected into `<style>`. |

---

## Compatibility

- **Node.js:** `>= 20.0.0`
- **NestJS:** `v11` & `v12` (Express & Fastify adapters)
- **Module formats:** Dual ESM (`.mjs`) and CommonJS (`.cjs`) with full TypeScript declarations (`.d.ts` / `.d.cts`)

---

## Related packages

`@dmarmijosa/nest-standard-openapi` is part of the **[NestJS Ecosystem Suite](https://github.com/dmarmijosa/nestjs-ecosystem-suite)**, a set of small, focused libraries for modern NestJS that work well together:

| Package | What it does |
| --- | --- |
| [`@dmarmijosa/nest-rpc`](https://www.npmjs.com/package/@dmarmijosa/nest-rpc) | End-to-end type-safe RPC contracts & fetch client |
| [`@dmarmijosa/nest-ai-guardrails`](https://www.npmjs.com/package/@dmarmijosa/nest-ai-guardrails) | PII redaction, prompt-injection defense, budgets & semantic cache |

## Author & support

Built and maintained by **Danny Armijos** — Senior Full Stack Developer (Angular · NestJS).

- Website: [danny-armijos.com](https://danny-armijos.com)
- LinkedIn: [linkedin.com/in/dmarmijosa](https://www.linkedin.com/in/dmarmijosa)
- GitHub: [@dmarmijosa](https://github.com/dmarmijosa)

Found a bug or have an idea? [Open an issue](https://github.com/dmarmijosa/nestjs-ecosystem-suite/issues). If this package saves you time, a ⭐ on [GitHub](https://github.com/dmarmijosa/nestjs-ecosystem-suite) helps others find it.

## License

[MIT](https://github.com/dmarmijosa/nestjs-ecosystem-suite/blob/main/packages/nest-standard-openapi/LICENSE) © [Danny Armijos](https://danny-armijos.com)
