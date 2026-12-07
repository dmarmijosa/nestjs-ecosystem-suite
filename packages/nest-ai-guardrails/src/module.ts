import {
  Module,
  type DynamicModule,
  type InjectionToken,
  type ModuleMetadata,
  type OptionalFactoryDependency,
  type Provider,
} from '@nestjs/common';
import { APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import {
  AI_BUDGET_OPTIONS,
  AiBudgetService,
  GUARDRAILS_STORE,
  type AiBudgetServiceOptions,
} from './budget.js';
import { PromptInjectionDetector, type PromptInjectionOptions } from './injection.js';
import { AiGuardrailsInterceptor } from './interceptor.js';
import { PiiRedactor, type PiiRedactOptions } from './pii.js';
import { ModelPricingRegistry, type ModelPricing } from './pricing.js';
import {
  EMBEDDING_PROVIDER,
  LocalNgramEmbedder,
  SEMANTIC_CACHE_OPTIONS,
  SemanticCacheService,
  type EmbeddingProvider,
  type SemanticCacheServiceOptions,
} from './semantic-cache.js';
import { InMemoryGuardrailsStore, type GuardrailsStore } from './store.js';

export const AI_GUARDRAILS_OPTIONS = 'AI_GUARDRAILS_OPTIONS';

export interface AiGuardrailsModuleOptions {
  /** Register module globally across the NestJS application. Defaults to `true`. */
  isGlobal?: boolean;
  /**
   * Automatically register `AiGuardrailsInterceptor` as a global `APP_INTERCEPTOR`.
   * Set to `false` if you prefer applying `@UseInterceptors(AiGuardrailsInterceptor)` manually.
   * Defaults to `true`.
   */
  registerGlobalInterceptor?: boolean;
  /** Pluggable store implementation (e.g. Redis, Postgres). Defaults to `InMemoryGuardrailsStore`. */
  store?: GuardrailsStore;
  /** Pluggable embedding provider for semantic cache. Defaults to `LocalNgramEmbedder`. */
  embeddingProvider?: EmbeddingProvider;
  /** Custom or overridden model pricing entries. */
  modelPricing?: Record<string, ModelPricing>;
  /** Default options for `PiiRedactor`. */
  pii?: PiiRedactOptions;
  /** Default options for `PromptInjectionDetector`. */
  promptInjection?: PromptInjectionOptions;
  /** Default options for `AiBudgetService`. */
  budget?: AiBudgetServiceOptions;
  /** Default options for `SemanticCacheService`. */
  semanticCache?: SemanticCacheServiceOptions;
}

export interface AiGuardrailsModuleAsyncOptions extends Pick<ModuleMetadata, 'imports'> {
  isGlobal?: boolean;
  registerGlobalInterceptor?: boolean;
  useFactory: (
    ...args: any[]
  ) => Promise<AiGuardrailsModuleOptions> | AiGuardrailsModuleOptions;
  inject?: Array<InjectionToken | OptionalFactoryDependency>;
}

function buildCoreProviders(registerGlobalInterceptor: boolean): Provider[] {
  const providers: Provider[] = [
    {
      provide: GUARDRAILS_STORE,
      useFactory: (opts: AiGuardrailsModuleOptions) =>
        opts.store ?? new InMemoryGuardrailsStore(),
      inject: [AI_GUARDRAILS_OPTIONS],
    },
    {
      provide: EMBEDDING_PROVIDER,
      useFactory: (opts: AiGuardrailsModuleOptions) =>
        opts.embeddingProvider ?? new LocalNgramEmbedder(),
      inject: [AI_GUARDRAILS_OPTIONS],
    },
    {
      provide: AI_BUDGET_OPTIONS,
      useFactory: (opts: AiGuardrailsModuleOptions) => opts.budget ?? {},
      inject: [AI_GUARDRAILS_OPTIONS],
    },
    {
      provide: SEMANTIC_CACHE_OPTIONS,
      useFactory: (opts: AiGuardrailsModuleOptions) => opts.semanticCache ?? {},
      inject: [AI_GUARDRAILS_OPTIONS],
    },
    {
      provide: ModelPricingRegistry,
      useFactory: (opts: AiGuardrailsModuleOptions) =>
        new ModelPricingRegistry(opts.modelPricing),
      inject: [AI_GUARDRAILS_OPTIONS],
    },
    {
      provide: PiiRedactor,
      useFactory: (opts: AiGuardrailsModuleOptions) => new PiiRedactor(opts.pii),
      inject: [AI_GUARDRAILS_OPTIONS],
    },
    {
      provide: PromptInjectionDetector,
      useFactory: (opts: AiGuardrailsModuleOptions) =>
        new PromptInjectionDetector(opts.promptInjection),
      inject: [AI_GUARDRAILS_OPTIONS],
    },
    {
      provide: AiBudgetService,
      useFactory: (
        store: GuardrailsStore,
        pricing: ModelPricingRegistry,
        budgetOpts: AiBudgetServiceOptions,
      ) => new AiBudgetService(store, pricing, budgetOpts),
      inject: [GUARDRAILS_STORE, ModelPricingRegistry, AI_BUDGET_OPTIONS],
    },
    {
      provide: SemanticCacheService,
      useFactory: (
        store: GuardrailsStore,
        embedder: EmbeddingProvider,
        cacheOpts: SemanticCacheServiceOptions,
      ) => new SemanticCacheService(store, embedder, cacheOpts),
      inject: [GUARDRAILS_STORE, EMBEDDING_PROVIDER, SEMANTIC_CACHE_OPTIONS],
    },
    {
      provide: AiGuardrailsInterceptor,
      useFactory: (
        reflector: Reflector,
        pii: PiiRedactor,
        detector: PromptInjectionDetector,
        budget: AiBudgetService,
        cache: SemanticCacheService,
      ) => new AiGuardrailsInterceptor(reflector, pii, detector, budget, cache),
      inject: [
        Reflector,
        PiiRedactor,
        PromptInjectionDetector,
        AiBudgetService,
        SemanticCacheService,
      ],
    },
  ];

  if (registerGlobalInterceptor) {
    providers.push({
      provide: APP_INTERCEPTOR,
      useExisting: AiGuardrailsInterceptor,
    });
  }

  return providers;
}

const CORE_EXPORTS = [
  AI_GUARDRAILS_OPTIONS,
  GUARDRAILS_STORE,
  EMBEDDING_PROVIDER,
  ModelPricingRegistry,
  PiiRedactor,
  PromptInjectionDetector,
  AiBudgetService,
  SemanticCacheService,
  AiGuardrailsInterceptor,
];

@Module({})
export class AiGuardrailsModule {
  static forRoot(options: AiGuardrailsModuleOptions = {}): DynamicModule {
    const isGlobal = options.isGlobal ?? true;
    const registerGlobalInterceptor = options.registerGlobalInterceptor ?? true;

    return {
      module: AiGuardrailsModule,
      global: isGlobal,
      providers: [
        {
          provide: AI_GUARDRAILS_OPTIONS,
          useValue: options,
        },
        ...buildCoreProviders(registerGlobalInterceptor),
      ],
      exports: CORE_EXPORTS,
    };
  }

  static forRootAsync(options: AiGuardrailsModuleAsyncOptions): DynamicModule {
    const isGlobal = options.isGlobal ?? true;
    const registerGlobalInterceptor = options.registerGlobalInterceptor ?? true;

    return {
      module: AiGuardrailsModule,
      global: isGlobal,
      imports: options.imports ?? [],
      providers: [
        {
          provide: AI_GUARDRAILS_OPTIONS,
          useFactory: options.useFactory,
          inject: options.inject ?? [],
        },
        ...buildCoreProviders(registerGlobalInterceptor),
      ],
      exports: CORE_EXPORTS,
    };
  }
}
