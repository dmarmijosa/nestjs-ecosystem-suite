import {
  Inject,
  Injectable,
  Module,
  type DynamicModule,
  type OnModuleInit,
} from '@nestjs/common';
import { HttpAdapterHost, MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { normalizePath, StandardOpenApiBuilder } from './builder.js';
import { STANDARD_OPENAPI_OPTIONS } from './constants.js';
import { renderScalarHtml } from './scalar.js';
import type { OpenApiDocument, StandardOpenApiModuleOptions } from './types.js';

/**
 * Injectable service holding the generated OpenAPI 3.1.0 document for programmatic access.
 */
@Injectable()
export class StandardOpenApiService {
  private document?: OpenApiDocument;

  setDocument(document: OpenApiDocument): void {
    this.document = document;
  }

  getDocument(): OpenApiDocument | undefined {
    return this.document;
  }
}

/**
 * NestJS module that automatically inspects registered controllers during application bootstrap,
 * generates an **OpenAPI 3.1.0** document from Standard Schema decorators, and serves both
 * the JSON specification (`GET /openapi.json`) and **Scalar API Reference** UI (`GET /docs`)
 * directly via `HttpAdapterHost` (compatible with both Express and Fastify).
 */
@Module({})
export class StandardOpenApiModule implements OnModuleInit {
  constructor(
    @Inject(ModulesContainer)
    private readonly modulesContainer: ModulesContainer,
    @Inject(HttpAdapterHost)
    private readonly httpAdapterHost: HttpAdapterHost,
    @Inject(StandardOpenApiService)
    private readonly openApiService: StandardOpenApiService,
    @Inject(STANDARD_OPENAPI_OPTIONS)
    private readonly options: StandardOpenApiModuleOptions,
  ) {}

  static forRoot(options: StandardOpenApiModuleOptions): DynamicModule {
    return {
      module: StandardOpenApiModule,
      providers: [
        {
          provide: STANDARD_OPENAPI_OPTIONS,
          useValue: options,
        },
        StandardOpenApiService,
      ],
      exports: [StandardOpenApiService],
    };
  }

  onModuleInit(): void {
    if (this.options.enabled === false) {
      return;
    }

    const document = StandardOpenApiBuilder.createDocumentFromContainer(
      this.modulesContainer,
      this.options,
      new MetadataScanner(),
      new Reflector(),
    );

    this.openApiService.setDocument(document);

    const httpAdapter = this.httpAdapterHost?.httpAdapter;
    if (!httpAdapter) {
      return;
    }

    const jsonPath = normalizePath(this.options.jsonPath ?? '/openapi.json');
    const docsPath = normalizePath(this.options.docsPath ?? '/docs');
    const html = renderScalarHtml({
      jsonPath,
      title: this.options.title,
      scalar: this.options.scalar,
    });

    httpAdapter.get(jsonPath, (_req: unknown, res: unknown) => {
      httpAdapter.setHeader(res, 'Content-Type', 'application/json; charset=utf-8');
      httpAdapter.reply(res, document, 200);
    });

    httpAdapter.get(docsPath, (_req: unknown, res: unknown) => {
      httpAdapter.setHeader(res, 'Content-Type', 'text/html; charset=utf-8');
      httpAdapter.reply(res, html, 200);
    });
  }
}
