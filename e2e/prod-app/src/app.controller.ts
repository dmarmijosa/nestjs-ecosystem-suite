import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  RpcController,
  RpcHandler,
  RpcInput,
  type InferRouteInput,
  type InferRouteOutput,
} from '@dmarmijosa/nest-rpc';
import {
  StandardApiBody,
  StandardApiOperation,
  StandardApiQuery,
  StandardApiResponse,
  StandardApiTags,
} from '@dmarmijosa/nest-standard-openapi';
import {
  AiBudget,
  AiSemanticCache,
  PiiRedact,
  PromptGuard,
} from '@dmarmijosa/nest-ai-guardrails';
import { z } from 'zod';
import {
  appContract,
  ChatInputSchema,
  ChatOutputSchema,
  CreateTaskBodySchema,
  ListTasksQuerySchema,
  TaskSchema,
} from './contract.js';

type Task = z.infer<typeof TaskSchema>;

@StandardApiTags('Health')
@Controller('health')
export class HealthController {
  @Get()
  @StandardApiOperation({ summary: 'Health check' })
  @StandardApiResponse(
    200,
    z.object({
      status: z.literal('ok'),
      node: z.string(),
      env: z.string(),
    }),
  )
  check() {
    return {
      status: 'ok' as const,
      node: process.version,
      env: process.env.NODE_ENV ?? 'development',
    };
  }
}

@StandardApiTags('Tasks')
@RpcController()
export class TasksRpcController {
  private readonly tasks: Task[] = [
    { id: 'task-1', title: 'Ship NestJS ecosystem', priority: 'high', status: 'open' },
  ];

  @RpcHandler(appContract.tasks.list)
  @StandardApiOperation({ summary: 'List all tasks' })
  @StandardApiQuery(ListTasksQuerySchema)
  @StandardApiResponse(200, z.array(TaskSchema), { description: 'List of tasks' })
  list(
    @RpcInput() input: InferRouteInput<typeof appContract.tasks.list>,
  ): InferRouteOutput<typeof appContract.tasks.list> {
    if (input.query?.status) {
      return this.tasks.filter((t) => t.status === input.query.status);
    }
    return [...this.tasks];
  }

  @RpcHandler(appContract.tasks.create)
  @StandardApiOperation({ summary: 'Create a new task' })
  @StandardApiBody(CreateTaskBodySchema)
  @StandardApiResponse(201, TaskSchema, { description: 'Task created' })
  create(
    @RpcInput() input: InferRouteInput<typeof appContract.tasks.create>,
  ): InferRouteOutput<typeof appContract.tasks.create> {
    const task: Task = {
      id: `task-${this.tasks.length + 1}`,
      title: input.body.title,
      priority: input.body.priority,
      status: 'open',
    };
    this.tasks.push(task);
    return task;
  }
}

@StandardApiTags('AI Guardrails')
@Controller('ai')
export class AiController {
  private handlerCallCount = 0;

  @Get('stats')
  @StandardApiOperation({ summary: 'Get AI handler invocation counter' })
  @StandardApiResponse(200, z.object({ handlerCallCount: z.number().int() }))
  stats() {
    return { handlerCallCount: this.handlerCallCount };
  }

  @Post('chat')
  @StandardApiOperation({ summary: 'AI chat protected by PII, PromptGuard, Budget, and Semantic Cache' })
  @StandardApiBody(ChatInputSchema)
  @StandardApiResponse(201, ChatOutputSchema, { description: 'Guarded AI response' })
  @PromptGuard({ mode: 'block', threshold: 0.5 })
  @PiiRedact({ redactInput: true, restoreOutput: false })
  @AiBudget({ maxCostUsd: 1.0, window: 'daily' })
  @AiSemanticCache({ ttlMs: 60_000, minSimilarity: 0.72, namespace: 'prod-chat' })
  chat(@Body() body: { prompt: string }) {
    this.handlerCallCount += 1;
    return {
      receivedPrompt: body.prompt,
      reply: `Assistant response for: ${body.prompt}`,
      handlerCallCount: this.handlerCallCount,
      usage: {
        // gpt-4o: 100k input ($0.25) + 50k output ($0.50) = $0.75 per call
        model: 'gpt-4o',
        inputTokens: 100_000,
        outputTokens: 50_000,
      },
    };
  }
}
