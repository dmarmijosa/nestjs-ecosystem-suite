# Changelog

All notable changes to `@dmarmijosa/nest-ai-guardrails` will be documented in this file.

## [1.0.1] - 2026-12-07

### Changed
- Improved npm presentation: banner, badges, table of contents, related packages and author sections.
- Absolute links in README so they work on npmjs.com.
- Package metadata: author details and additional keywords.

## [1.0.0] - 2026-12-07

### Added
- Pluggable `GuardrailsStore` interface and zero-dependency `InMemoryGuardrailsStore` with TTL expiration.
- `ModelPricingRegistry` with built-in pricing for OpenAI (GPT-4o, GPT-4.1, o3-mini), Anthropic (Claude 3.7 Sonnet, Claude 4 Sonnet/Opus), and Google Gemini (2.5 Pro/Flash), plus custom model registration.
- `PiiRedactor` with Luhn-validated credit cards, ISO-7064 Mod-97 IBANs, emails, phones, SSNs, IPv4 addresses, API keys/tokens (OpenAI, Anthropic, AWS, GitHub, JWT, Bearer), custom rules, recursive `redactObject()`, and reversible `restore()`.
- `PromptInjectionDetector` with weighted multi-category heuristics (`instruction_override`, `jailbreak`, `system_prompt_exfiltration`, `delimiter_spoofing`, `obfuscation_smuggling`), `'block'` (HTTP 400) and `'audit'` modes.
- `AiBudgetService` with per-tenant hourly/daily/monthly token and USD spend tracking, soft-limit callbacks, and hard-limit HTTP 429 enforcement.
- `SemanticCacheService` with exact-match fast path, cosine similarity lookup, tenant/namespace isolation, hit/miss metrics, pluggable `EmbeddingProvider`, and zero-dependency `LocalNgramEmbedder`.
- NestJS `AiGuardrailsModule.forRoot()` / `forRootAsync()`, `AiGuardrailsInterceptor`, and `@PiiRedact`, `@PromptGuard`, `@AiBudget`, `@AiSemanticCache`, and `@AiGuardrails` decorators.
- Dual ESM (`.mjs` + `.d.ts`) and CJS (`.cjs` + `.d.cts`) builds compatible with NestJS v11 and v12.
