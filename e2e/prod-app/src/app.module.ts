import { Module } from '@nestjs/common';
import { RpcModule } from '@dmarmijosa/nest-rpc';
import { StandardOpenApiModule } from '@dmarmijosa/nest-standard-openapi';
import { AiGuardrailsModule } from '@dmarmijosa/nest-ai-guardrails';
import { AiController, HealthController, TasksRpcController } from './app.controller.js';

@Module({
  imports: [
    RpcModule.forRoot({
      validateResponses: true,
      isGlobal: true,
    }),
    StandardOpenApiModule.forRoot({
      title: 'NestJS Ecosystem Production App',
      version: '1.0.0',
      description: 'Combined E2E integration app for nest-rpc, nest-standard-openapi, and nest-ai-guardrails',
      docsPath: '/docs',
      jsonPath: '/openapi.json',
      enabled: true,
      scalar: {
        theme: 'purple',
        darkMode: true,
      },
    }),
    AiGuardrailsModule.forRoot({
      isGlobal: true,
      registerGlobalInterceptor: true,
      promptInjection: {
        mode: 'block',
        threshold: 0.5,
      },
      budget: {
        defaultWindow: 'daily',
      },
    }),
  ],
  controllers: [HealthController, TasksRpcController, AiController],
})
export class AppModule {}
