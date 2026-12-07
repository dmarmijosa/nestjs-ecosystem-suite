# Plan Maestro: NestJS Community Libraries Suite

Repositorio monorepo ubicado en `/Users/dmarmijosa/Desktop/proyectos/nestjs-ecosystem-suite` que agrupa 3 librerías modernas para **NestJS v11/v12** (ESM + CJS dual build, TypeScript estricto, Standard Schema v1, cero dependencias pesadas innecesarias).

---

## Paquetes a Construir y Publicar en npm (`@dmarmijosa/*`)

### 1. `@dmarmijosa/nest-rpc`
**Objetivo:** Cliente RPC 100% Type-Safe sin codegen (inspirado en Hono `hc` / ts-rest), diseñado de forma nativa para NestJS v11/v12 y Standard Schema (`Zod`, `Valibot`, `ArkType`).

* **Arquitectura:**
  * `defineRoute(config)` y `defineContract(routes)` — definición declarativa de contratos compartibles entre backend y frontend con esquemas `StandardSchemaV1` para `params`, `query`, `body`, `headers` y `response`.
  * `@RpcController(contract)` / `@RpcHandler(contract.route)` — decoradores NestJS + Pipe/Interceptor automático que valida `params`, `query`, `body` contra el Standard Schema y retorna `400 BadRequestException` estructurado ante errores de validación.
  * `createNestClient<typeof contract>(options)` — cliente `fetch` sin codegen con inferencia total de tipos en entrada y salida, manejo de errores tipado (`RpcClientError`), interceptores de request/response, headers dinámicos y soporte de `AbortSignal`.
  * Subpath `@dmarmijosa/nest-rpc/client` (100% libre de dependencias de NestJS para usar en navegadores, React, Angular, Next.js, etc.).

### 2. `@dmarmijosa/nest-standard-openapi`
**Objetivo:** Bridge universal **Standard Schema ↔ OpenAPI 3.1 + Scalar UI** para NestJS sin clases DTO ni `class-validator`.

* **Arquitectura:**
  * Conversor universal de esquemas `StandardJSONSchemaV1` (`~standard.jsonSchema.input / output`, soportado por Zod v4+, Valibot, ArkType, etc.) con fallback inteligente y soporte de `$ref` nombrados.
  * Decoradores declarativos: `@StandardApiTags()`, `@StandardApiOperation()`, `@StandardApiBody(schema)`, `@StandardApiQuery(schema)`, `@StandardApiParam(name, schema)`, `@StandardApiResponse(status, schema)`.
  * `StandardOpenApiBuilder` + `StandardOpenApiModule.forRoot(options)` que inspecciona los controladores registrados en `ModulesContainer` / `MetadataScanner`, genera un documento **OpenAPI 3.1.0** válido y expone automáticamente `/openapi.json` y una UI moderna con **Scalar** en `/docs` (configurable).

### 3. `@dmarmijosa/nest-ai-guardrails`
**Objetivo:** Capa de seguridad, control de costes y caché semántica para producción encima de `@nestjs/ai` y `@nestjs/mcp` (y cualquier endpoint o servicio de IA en NestJS).

* **Arquitectura:**
  * `AiGuardrailsModule.forRoot(options)` / `forRootAsync(options)` con arquitectura modular y stores intercambiables (`InMemoryStore` incluido + interfaz `GuardrailsStore` lista para Redis/Postgres).
  * **PII Redaction (`PiiRedactor` + `@PiiRedact()`):** Detección y enmascaramiento configurable de emails, teléfonos, tarjetas de crédito (con validación Luhn), SSN/DNI/IBAN, IPs y API keys/tokens (OpenAI, AWS, JWT, Bearer), con opción de restauración reversible opcional por contexto.
  * **Prompt Injection Guard (`PromptInjectionDetector` + `@PromptGuard()`):** Motor heurístico multi-regla con scoring configurable (jailbreaks, override de instrucciones, exfiltración de system prompt, delimitadores maliciosos) que bloquea (`400`/`403`) o alerta según modo (`block` | `audit`).
  * **Per-Tenant Cost & Token Budget (`AiBudgetService` + `@AiBudget()`):** Presupuestos por tenant/usuario (por hora/día/mes), tabla de precios de modelos extensible (OpenAI, Anthropic, Gemini), soft-limit warnings y hard-limit enforcement (`429 TooManyRequestsException`).
  * **Semantic & Normalized Caching (`SemanticCacheService` + `@AiSemanticCache()`):** Caché por similitud coseno sobre embeddings (pluggable embedder + embedder léxico TF/n-gram integrado zero-dependency para pruebas y casos ligeros), con TTL y aislamiento por tenant.

---

## Estándares de Calidad y Documentación para npm

Cada paquete debe incluir:
1. `package.json` completo: `name`, `version: "1.0.0"`, `description`, `keywords`, `license: "MIT"`, `author`, `repository`, `exports` dual ESM (`.mjs` + `.d.mts`) y CJS (`.cjs` + `.d.cts`), `files: ["dist", "README.md", "LICENSE", "CHANGELOG.md"]`, `publishConfig: { "access": "public" }`, `peerDependencies` compatibles con NestJS `^11.0.0 || ^12.0.0`.
2. `README.md` nivel producción para npm: badges, problema que resuelve, instalación, Quick Start completo, ejemplos con Zod y Valibot, tabla de API/opciones, compatibilidad y licencia.
3. `LICENSE` (MIT) y `CHANGELOG.md`.
4. Tests unitarios y de integración reales con Vitest + `@nestjs/testing` + `supertest` (probando casos felices, edge cases, errores de validación, concurrencia y compatibilidad ESM/CJS).

---

## Fases de Ejecución

1. **Fase 1 (Paralela — Authors):** Implementación, build dual ESM/CJS, documentación npm y tests exhaustivos de los 3 paquetes (`rpc-author`, `openapi-author`, `ai-guard-author`).
2. **Fase 2 (Verificación Local — `@verifer`):** Build global, typecheck estricto, ejecución repetida de suites de tests, verificación de empaquetado (`npm pack --dry-run`), pruebas de importación ESM + CJS y app E2E integrada en `e2e/prod-app/`.
3. **Fase 3 (Publicación npm — `@verifer`):** Publicación oficial en `registry.npmjs.org` (`npm publish --access public`) de los 3 paquetes y verificación en vivo con `npm view`.
4. **Fase 4 (Pruebas de Producción en Docker — `@verifer`):** Construcción de contenedores multi-stage de producción (Node 22 y Node 24, `NODE_ENV=production`) instalando los paquetes **directamente desde npm**, levantando la app NestJS en Docker, ejecutando batería de pruebas E2E contra el contenedor en ejecución y validando salud, logs y compatibilidad.
