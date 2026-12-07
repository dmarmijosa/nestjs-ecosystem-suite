# Changelog

All notable changes to `@dmarmijosa/nest-standard-openapi` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-12-07

### Changed
- Improved npm presentation: banner, badges, table of contents, related packages and author sections.
- Absolute links in README so they work on npmjs.com.
- Package metadata: author details and additional keywords.

## [1.0.0] - 2026-12-07

### Added
- Universal Standard Schema (`StandardJSONSchemaV1` / `StandardSchemaV1`) and plain JSON Schema converter (`toOpenApiSchema`, `withOpenApiMeta`, `registerSchema`, `SchemaRegistry`, `UnsupportedSchemaError`).
- Declarative NestJS OpenAPI decorators: `@StandardApiTags`, `@StandardApiOperation`, `@StandardApiBody`, `@StandardApiQuery`, `@StandardApiParam`, `@StandardApiHeader`, `@StandardApiResponse`, `@StandardApiExclude`.
- OpenAPI 3.1.0 document generator (`StandardOpenApiBuilder.createDocument` and standalone `buildOpenApiDocument`).
- `StandardOpenApiModule.forRoot()` with automatic Express & Fastify route mounting (`GET /openapi.json` and `GET /docs`) and injectable `StandardOpenApiService`.
- Built-in Scalar API Reference UI renderer (`renderScalarHtml`) with theme, layout, dark mode, and custom CSS support.
- Dual ESM + CJS build with full TypeScript declarations for NestJS v11 and v12.
