import { applyDecorators, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { BudgetCheckOptions } from './budget.js';
import type { PromptInjectionOptions } from './injection.js';
import type { PiiRedactOptions } from './pii.js';

export const PII_REDACT_METADATA = 'ai_guardrails:pii_redact';
export const PROMPT_GUARD_METADATA = 'ai_guardrails:prompt_guard';
export const AI_BUDGET_METADATA = 'ai_guardrails:budget';
export const AI_SEMANTIC_CACHE_METADATA = 'ai_guardrails:semantic_cache';

export interface PiiDecoratorOptions extends PiiRedactOptions {
  /** Redact PII from incoming request body/arguments. Defaults to `true`. */
  redactInput?: boolean;
  /** Redact PII from outgoing handler response. Defaults to `false`. */
  redactOutput?: boolean;
  /** Restore placeholders back to original values in the outgoing response. Defaults to `false`. */
  restoreOutput?: boolean;
}

export interface PromptGuardDecoratorOptions extends PromptInjectionOptions {
  /** Field names to inspect in request body/args. Defaults to `['prompt', 'message', 'messages', 'input', 'query', 'content']`. */
  fields?: string[];
  /** Custom extractor returning one or more prompt strings from the ExecutionContext. */
  extractor?: (context: ExecutionContext) => string | string[] | undefined;
}

export interface AiBudgetDecoratorOptions extends BudgetCheckOptions {
  /** Custom tenant ID extractor. Defaults to `x-tenant-id` header, `req.user.tenantId`, `body.tenantId`, or `'default'`. */
  tenantExtractor?: (context: ExecutionContext) => string;
}

export interface AiSemanticCacheDecoratorOptions {
  /** Time-to-live in milliseconds. */
  ttlMs?: number;
  /** Minimum cosine similarity (0..1) for a semantic hit. */
  minSimilarity?: number;
  /** Optional cache namespace (defaults to controller + handler name). */
  namespace?: string;
  /** Custom prompt key extractor. */
  keyExtractor?: (context: ExecutionContext) => string | undefined;
  /** Custom tenant ID extractor for multi-tenant cache isolation. */
  tenantExtractor?: (context: ExecutionContext) => string;
}

export interface AiGuardrailsDecoratorOptions {
  pii?: boolean | PiiDecoratorOptions;
  promptGuard?: boolean | PromptGuardDecoratorOptions;
  budget?: AiBudgetDecoratorOptions;
  cache?: boolean | AiSemanticCacheDecoratorOptions;
}

/**
 * Redacts PII in incoming request payloads/arguments and optionally in outgoing responses.
 */
export function PiiRedact(options: PiiDecoratorOptions = {}): MethodDecorator & ClassDecorator {
  return SetMetadata(PII_REDACT_METADATA, {
    redactInput: true,
    redactOutput: false,
    restoreOutput: false,
    ...options,
  } satisfies PiiDecoratorOptions);
}

/**
 * Scans incoming prompts for prompt injection and jailbreak attempts.
 */
export function PromptGuard(
  options: PromptGuardDecoratorOptions = {},
): MethodDecorator & ClassDecorator {
  return SetMetadata(PROMPT_GUARD_METADATA, options);
}

/**
 * Enforces per-tenant token and USD cost budgets before execution,
 * and automatically records usage if the response includes a `usage` object.
 */
export function AiBudget(options: AiBudgetDecoratorOptions): MethodDecorator & ClassDecorator {
  return SetMetadata(AI_BUDGET_METADATA, options);
}

/**
 * Checks the semantic cache before handler execution and caches responses on miss.
 */
export function AiSemanticCache(
  options: AiSemanticCacheDecoratorOptions = {},
): MethodDecorator & ClassDecorator {
  return SetMetadata(AI_SEMANTIC_CACHE_METADATA, options);
}

/**
 * All-in-one composite decorator combining `@PiiRedact`, `@PromptGuard`, `@AiBudget`, and `@AiSemanticCache`.
 */
export function AiGuardrails(
  options: AiGuardrailsDecoratorOptions,
): MethodDecorator & ClassDecorator {
  const decorators: Array<MethodDecorator & ClassDecorator> = [];

  if (options.pii) {
    decorators.push(PiiRedact(options.pii === true ? {} : options.pii));
  }
  if (options.promptGuard) {
    decorators.push(PromptGuard(options.promptGuard === true ? {} : options.promptGuard));
  }
  if (options.budget) {
    decorators.push(AiBudget(options.budget));
  }
  if (options.cache) {
    decorators.push(AiSemanticCache(options.cache === true ? {} : options.cache));
  }

  return applyDecorators(...decorators);
}
