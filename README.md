# NestJS Ecosystem Suite

Modern, production-ready community libraries for **NestJS v11 / v12**, built with strict TypeScript, dual ESM + CJS output, and zero unnecessary boilerplate.

## Packages

| Package | Version | Description | Links |
| --- | --- | --- | --- |
| [`@dmarmijosa/nest-rpc`](./packages/nest-rpc) | `1.0.0` | Zero-codegen, end-to-end type-safe RPC contracts & `fetch` client for NestJS with Standard Schema (Zod, Valibot, ArkType). | [README](./packages/nest-rpc/README.md) · [npm](https://www.npmjs.com/package/@dmarmijosa/nest-rpc) |
| [`@dmarmijosa/nest-standard-openapi`](./packages/nest-standard-openapi) | `1.0.0` | Universal Standard Schema to OpenAPI 3.1 + Scalar API Reference UI bridge for NestJS with zero DTO classes. | [README](./packages/nest-standard-openapi/README.md) · [npm](https://www.npmjs.com/package/@dmarmijosa/nest-standard-openapi) |
| [`@dmarmijosa/nest-ai-guardrails`](./packages/nest-ai-guardrails) | `1.0.0` | Production AI Guardrails for NestJS, `@nestjs/ai`, and `@nestjs/mcp`: PII redaction, prompt injection defense, per-tenant token/USD budgets, and semantic caching. | [README](./packages/nest-ai-guardrails/README.md) · [npm](https://www.npmjs.com/package/@dmarmijosa/nest-ai-guardrails) |

## Quick Install

```bash
# Type-safe RPC contracts + lightweight client
npm install @dmarmijosa/nest-rpc

# OpenAPI 3.1 + Scalar UI from Standard Schema (Zod v4, ArkType, Valibot)
npm install @dmarmijosa/nest-standard-openapi

# AI & MCP Guardrails (PII, Prompt Injection, Budgets, Semantic Cache)
npm install @dmarmijosa/nest-ai-guardrails
```

## Monorepo Structure

```text
nestjs-ecosystem-suite/
├── packages/
│   ├── nest-rpc/                # @dmarmijosa/nest-rpc
│   ├── nest-standard-openapi/   # @dmarmijosa/nest-standard-openapi
│   └── nest-ai-guardrails/      # @dmarmijosa/nest-ai-guardrails
├── e2e/
│   └── prod-app/                # Standalone NestJS v12 app combining all 3 libraries
└── docker/
    ├── Dockerfile.prod          # Multi-stage production Dockerfile (Node 22 & 24 Alpine)
    └── docker-compose.test.yml  # Production compatibility test matrix
```

## Development

Requires **Node.js >= 20** and **pnpm**.

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

## Production Docker Verification

The [`docker/`](./docker) directory includes a multi-stage production Dockerfile that installs all three published packages directly from `registry.npmjs.org` and verifies the combined [`e2e/prod-app`](./e2e/prod-app) on both Node 22 LTS and Node 24 Alpine images:

```bash
docker compose -f docker/docker-compose.test.yml up --build -d
TARGET_URL=http://127.0.0.1:3022 node e2e/prod-app/verify-live.mjs
TARGET_URL=http://127.0.0.1:3024 node e2e/prod-app/verify-live.mjs
docker compose -f docker/docker-compose.test.yml down
```

## License

MIT © [dmarmijosa](https://github.com/dmarmijosa)
