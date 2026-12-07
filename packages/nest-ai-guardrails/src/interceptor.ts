import {
  Inject,
  Injectable,
  Optional,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, of, switchMap, mergeMap, type Observable } from 'rxjs';
import { AiBudgetService } from './budget.js';
import {
  AI_BUDGET_METADATA,
  AI_SEMANTIC_CACHE_METADATA,
  PII_REDACT_METADATA,
  PROMPT_GUARD_METADATA,
  type AiBudgetDecoratorOptions,
  type AiSemanticCacheDecoratorOptions,
  type PiiDecoratorOptions,
  type PromptGuardDecoratorOptions,
} from './decorators.js';
import { PromptInjectionDetector } from './injection.js';
import { PiiRedactor } from './pii.js';
import { SemanticCacheService } from './semantic-cache.js';

const DEFAULT_PROMPT_FIELDS = ['prompt', 'message', 'messages', 'input', 'query', 'content'];

interface HttpLikeRequest {
  body?: unknown;
  query?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
  user?: { tenantId?: string; id?: string; sub?: string };
}

function getPayloadContainer(context: ExecutionContext): {
  type: string;
  request?: HttpLikeRequest;
  payload: unknown;
  setPayload: (next: unknown) => void;
} {
  const type = context.getType<string>();
  if (type === 'http') {
    const request = context.switchToHttp().getRequest<HttpLikeRequest>();
    return {
      type,
      request,
      payload: request?.body,
      setPayload: (next: unknown) => {
        if (request) {
          request.body = next;
        }
      },
    };
  }

  // Generic RPC / WebSocket / @nestjs/mcp / @nestjs/ai context
  const args = context.getArgs<unknown[]>();
  return {
    type,
    payload: args[0],
    setPayload: (next: unknown) => {
      if (args.length > 0) {
        args[0] = next;
      }
    },
  };
}

function defaultExtractTenantId(context: ExecutionContext): string {
  const type = context.getType<string>();
  if (type === 'http') {
    const req = context.switchToHttp().getRequest<HttpLikeRequest>();
    const headerVal = req?.headers?.['x-tenant-id'];
    if (typeof headerVal === 'string' && headerVal.trim()) {
      return headerVal.trim();
    }
    if (Array.isArray(headerVal) && headerVal[0]?.trim()) {
      return headerVal[0].trim();
    }
    if (req?.user?.tenantId) return String(req.user.tenantId);
    if (req?.body && typeof req.body === 'object' && 'tenantId' in req.body) {
      const bodyTenant = (req.body as Record<string, unknown>).tenantId;
      if (typeof bodyTenant === 'string' && bodyTenant.trim()) return bodyTenant.trim();
    }
    if (req?.user?.id) return String(req.user.id);
    return 'default';
  }

  const args = context.getArgs<unknown[]>();
  const first = args[0];
  if (first && typeof first === 'object' && 'tenantId' in first) {
    const t = (first as Record<string, unknown>).tenantId;
    if (typeof t === 'string' && t.trim()) return t.trim();
  }
  return 'default';
}

function extractStringsFromValue(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (value.trim()) out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string') {
        if (item.trim()) out.push(item);
      } else if (item && typeof item === 'object') {
        const record = item as Record<string, unknown>;
        if (typeof record.content === 'string') {
          out.push(record.content);
        } else if (typeof record.text === 'string') {
          out.push(record.text);
        } else if (Array.isArray(record.content)) {
          extractStringsFromValue(record.content, out);
        }
      }
    }
  }
}

function extractPromptsFromPayload(
  payload: unknown,
  fields: readonly string[],
  query?: Record<string, unknown>,
): string[] {
  const prompts: string[] = [];

  if (typeof payload === 'string') {
    if (payload.trim()) prompts.push(payload);
    return prompts;
  }

  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const field of fields) {
      if (field in record) {
        extractStringsFromValue(record[field], prompts);
      }
    }
  }

  if (prompts.length === 0 && query) {
    for (const field of fields) {
      if (field in query) {
        extractStringsFromValue(query[field], prompts);
      }
    }
  }

  return prompts;
}

function extractUsageFromResponse(response: unknown): {
  model?: string;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
} | null {
  if (!response || typeof response !== 'object') return null;
  const res = response as Record<string, unknown>;
  const usage = res.usage as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== 'object') return null;

  const inputTokens = Number(
    usage.inputTokens ?? usage.promptTokens ?? usage.prompt_tokens ?? 0,
  );
  const outputTokens = Number(
    usage.outputTokens ?? usage.completionTokens ?? usage.completion_tokens ?? 0,
  );

  if (Number.isNaN(inputTokens) && Number.isNaN(outputTokens)) return null;
  if (inputTokens <= 0 && outputTokens <= 0 && typeof usage.costUsd !== 'number') return null;

  const model =
    typeof usage.model === 'string'
      ? usage.model
      : typeof res.model === 'string'
        ? res.model
        : undefined;

  const costUsd = typeof usage.costUsd === 'number' ? usage.costUsd : undefined;

  return {
    model,
    inputTokens: Number.isNaN(inputTokens) ? 0 : inputTokens,
    outputTokens: Number.isNaN(outputTokens) ? 0 : outputTokens,
    costUsd,
  };
}

@Injectable()
export class AiGuardrailsInterceptor implements NestInterceptor {
  private readonly reflector: Reflector;

  constructor(
    @Optional() @Inject(Reflector) reflector?: Reflector,
    @Optional() @Inject(PiiRedactor) private readonly piiRedactor?: PiiRedactor,
    @Optional() @Inject(PromptInjectionDetector) private readonly injectionDetector?: PromptInjectionDetector,
    @Optional() @Inject(AiBudgetService) private readonly budgetService?: AiBudgetService,
    @Optional() @Inject(SemanticCacheService) private readonly semanticCache?: SemanticCacheService,
  ) {
    this.reflector = reflector ?? new Reflector();
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const targets = [context.getHandler(), context.getClass()];

    const piiMeta = this.reflector.getAllAndOverride<PiiDecoratorOptions | undefined>(
      PII_REDACT_METADATA,
      targets,
    );
    const promptGuardMeta = this.reflector.getAllAndOverride<
      PromptGuardDecoratorOptions | undefined
    >(PROMPT_GUARD_METADATA, targets);
    const budgetMeta = this.reflector.getAllAndOverride<AiBudgetDecoratorOptions | undefined>(
      AI_BUDGET_METADATA,
      targets,
    );
    const cacheMeta = this.reflector.getAllAndOverride<
      AiSemanticCacheDecoratorOptions | undefined
    >(AI_SEMANTIC_CACHE_METADATA, targets);

    // Fast path: no guardrails decorators attached to this route/handler
    if (!piiMeta && !promptGuardMeta && !budgetMeta && !cacheMeta) {
      return next.handle();
    }

    const container = getPayloadContainer(context);
    const pii = this.piiRedactor ?? new PiiRedactor();
    const detector = this.injectionDetector ?? new PromptInjectionDetector();

    let restoreFn: (<U>(output: U) => U) | undefined;
    let cacheKey: string | undefined;
    let cacheNamespace: string | undefined;
    let budgetTenantId: string | undefined;
    let cacheTenantId: string | undefined;

    const runPreChecks = async (): Promise<{ cachedHit: boolean; cachedValue?: unknown }> => {
      // 1. Prompt injection guard (inspect raw input before mutation)
      if (promptGuardMeta) {
        const extracted = promptGuardMeta.extractor
          ? promptGuardMeta.extractor(context)
          : extractPromptsFromPayload(
              container.payload,
              promptGuardMeta.fields ?? DEFAULT_PROMPT_FIELDS,
              container.request?.query,
            );

        const prompts = Array.isArray(extracted)
          ? extracted
          : typeof extracted === 'string'
            ? [extracted]
            : [];

        for (const text of prompts) {
          await detector.assertSafe(text, promptGuardMeta);
        }
      }

      // 2. Per-tenant budget enforcement (pre-check)
      if (budgetMeta && this.budgetService) {
        budgetTenantId = budgetMeta.tenantExtractor
          ? budgetMeta.tenantExtractor(context)
          : defaultExtractTenantId(context);
        await this.budgetService.checkBudget(budgetTenantId, budgetMeta);
      }

      // 3. PII redaction on incoming payload/arguments
      if (piiMeta && piiMeta.redactInput !== false && container.payload !== undefined) {
        const redactedResult = pii.redactObject(container.payload, piiMeta);
        container.setPayload(redactedResult.redacted);
        if (piiMeta.restoreOutput) {
          restoreFn = redactedResult.restore;
        }
      }

      // 4. Semantic cache lookup (performed on redacted payload so PII is never cached)
      if (cacheMeta && this.semanticCache) {
        cacheTenantId = cacheMeta.tenantExtractor
          ? cacheMeta.tenantExtractor(context)
          : defaultExtractTenantId(context);
        cacheNamespace =
          cacheMeta.namespace ??
          `${context.getClass().name}.${context.getHandler().name}`;

        cacheKey = cacheMeta.keyExtractor
          ? cacheMeta.keyExtractor(context)
          : extractPromptsFromPayload(
              container.payload,
              DEFAULT_PROMPT_FIELDS,
              container.request?.query,
            ).join('\n');

        if (cacheKey) {
          const hit = await this.semanticCache.get(cacheKey, {
            tenantId: cacheTenantId,
            namespace: cacheNamespace,
            minSimilarity: cacheMeta.minSimilarity,
          });
          if (hit.hit) {
            let finalValue = hit.value;
            if (restoreFn) {
              finalValue = restoreFn(finalValue);
            }
            return { cachedHit: true, cachedValue: finalValue };
          }
        }
      }

      return { cachedHit: false };
    };

    return from(runPreChecks()).pipe(
      switchMap((pre) => {
        if (pre.cachedHit) {
          return of(pre.cachedValue);
        }

        return next.handle().pipe(
          mergeMap(async (response) => {
            // 5. Auto-record token/cost usage if response contains `usage`
            if (budgetMeta && this.budgetService && budgetTenantId) {
              const usage = extractUsageFromResponse(response);
              if (usage) {
                await this.budgetService.recordUsage(budgetTenantId, usage);
              }
            }

            // 6. Store response in semantic cache (before restoring PII placeholders)
            if (cacheMeta && this.semanticCache && cacheKey) {
              await this.semanticCache.set(cacheKey, response, {
                tenantId: cacheTenantId,
                namespace: cacheNamespace,
                ttlMs: cacheMeta.ttlMs,
              });
            }

            // 7. Outgoing PII restore or redaction
            if (piiMeta) {
              if (restoreFn) {
                return restoreFn(response);
              }
              if (piiMeta.redactOutput) {
                return pii.redactObject(response, piiMeta).redacted;
              }
            }

            return response;
          }),
        );
      }),
    );
  }
}
