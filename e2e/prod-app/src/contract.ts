import { defineContract, defineRoute } from '@dmarmijosa/nest-rpc';
import { withOpenApiMeta } from '@dmarmijosa/nest-standard-openapi';
import { z } from 'zod';

export const TaskSchema = withOpenApiMeta(
  z.object({
    id: z.string(),
    title: z.string().min(3),
    priority: z.enum(['low', 'medium', 'high']),
    status: z.enum(['open', 'done']),
  }),
  { id: 'Task', description: 'A task managed by the RPC service' },
);

export const CreateTaskBodySchema = withOpenApiMeta(
  z.object({
    title: z.string().min(3),
    priority: z.enum(['low', 'medium', 'high']).default('medium'),
  }),
  { id: 'CreateTaskInput', description: 'Payload to create a new task' },
);

export const ListTasksQuerySchema = z.object({
  status: z.enum(['open', 'done']).optional(),
});

export const ChatInputSchema = withOpenApiMeta(
  z.object({
    prompt: z.string().min(1),
  }),
  { id: 'AiChatInput', description: 'Prompt sent to the guarded AI endpoint' },
);

export const ChatOutputSchema = withOpenApiMeta(
  z.object({
    receivedPrompt: z.string(),
    reply: z.string(),
    handlerCallCount: z.number().int(),
    usage: z.object({
      model: z.string(),
      inputTokens: z.number().int(),
      outputTokens: z.number().int(),
    }),
  }),
  { id: 'AiChatOutput', description: 'Guarded AI chat response' },
);

export const appContract = defineContract({
  tasks: {
    list: defineRoute({
      method: 'GET',
      path: '/rpc/tasks',
      query: ListTasksQuerySchema,
      response: z.array(TaskSchema),
      summary: 'List tasks',
      tags: ['Tasks'],
    }),
    create: defineRoute({
      method: 'POST',
      path: '/rpc/tasks',
      body: CreateTaskBodySchema,
      response: TaskSchema,
      summary: 'Create a task',
      tags: ['Tasks'],
    }),
  },
});
