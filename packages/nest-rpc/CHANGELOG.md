# Changelog

All notable changes to `@dmarmijosa/nest-rpc` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-12-07

### Changed
- Improved npm presentation: banner, badges, table of contents, related packages and author sections.
- Absolute links in README so they work on npmjs.com.
- Package metadata: author details and additional keywords.

## [1.0.0] - 2026-12-07

### Added
- Contract layer (`defineRoute`, `defineContract`, `validateStandardSchema`, `formatStandardIssues`) with full Standard Schema v1 (`Zod` v4, `Valibot`, `ArkType`) support and zero codegen.
- End-to-end TypeScript inference helpers (`InferRouteInput`, `InferRouteClientInput`, `InferRouteOutput`, `InferContract`).
- NestJS v11/v12 server decorators (`@RpcController`, `@RpcHandler`, `@RpcInput`), `RpcValidationInterceptor`, and `RpcModule.forRoot({ validateResponses })`.
- Zero-dependency browser & Node fetch client (`createNestClient`, `RpcClientError`) exported from both `@dmarmijosa/nest-rpc` and `@dmarmijosa/nest-rpc/client`.
- Dual ESM + CJS build with full `.d.ts` and `.d.cts` type declarations.
