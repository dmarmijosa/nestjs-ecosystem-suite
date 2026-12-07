import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  buildOpenApiDocument,
  clearRegisteredSchemas,
  convertExpressPathToOpenApi,
  normalizePath,
  registerSchema,
  renderScalarHtml,
  withOpenApiMeta,
} from '../src/index.js';

describe('builder & scalar utilities', () => {
  afterEach(() => {
    clearRegisteredSchemas();
  });

  it('normalizes paths cleanly', () => {
    expect(normalizePath()).toBe('/');
    expect(normalizePath('/')).toBe('/');
    expect(normalizePath('api/v1/', '/users/', ':id')).toBe('/api/v1/users/:id');
    expect(normalizePath('', '/health/')).toBe('/health');
  });

  it('converts Express :param segments to OpenAPI {param} syntax', () => {
    expect(convertExpressPathToOpenApi('/orgs/:orgId/users/:userId')).toEqual({
      openApiPath: '/orgs/{orgId}/users/{userId}',
      pathParams: ['orgId', 'userId'],
    });

    expect(convertExpressPathToOpenApi('/items/:id?')).toEqual({
      openApiPath: '/items/{id}',
      pathParams: ['id'],
    });
  });

  it('builds a standalone OpenAPI 3.1.0 document programmatically', () => {
    const CreateTaskSchema = withOpenApiMeta(
      z.object({
        title: z.string().min(1),
        priority: z.enum(['low', 'high']).optional(),
      }),
      { id: 'CreateTaskDto' },
    );

    const TaskSchema = registerSchema(
      'Task',
      z.object({
        id: z.string(),
        title: z.string(),
        done: z.boolean(),
      }),
    );

    const QuerySchema = z.object({
      page: z.number().int().min(1).describe('Page number'),
      search: z.string().optional(),
    });

    const doc = buildOpenApiDocument(
      [
        {
          method: 'get',
          path: '/orgs/:orgId/tasks',
          tags: ['Tasks'],
          operation: {
            summary: 'List tasks',
            operationId: 'listTasks',
          },
          queries: [{ schema: QuerySchema }],
          headers: [
            {
              name: 'x-tenant-id',
              schema: z.string(),
              options: { required: true, description: 'Tenant identifier' },
            },
          ],
          responses: [
            {
              status: '200',
              schema: z.array(TaskSchema),
              options: { description: 'List of tasks' },
            },
          ],
        },
        {
          method: 'post',
          path: '/orgs/:orgId/tasks',
          tags: ['Tasks'],
          operation: {
            summary: 'Create task',
            security: [{ bearerAuth: [] }],
          },
          params: [
            {
              name: 'orgId',
              schema: z.string().uuid(),
              options: { description: 'Organization UUID' },
            },
          ],
          body: {
            schema: CreateTaskSchema,
            options: { description: 'New task payload' },
          },
          responses: [
            { status: '201', schema: TaskSchema },
            { status: '400', options: { description: 'Validation failed' } },
          ],
        },
      ],
      {
        title: 'Task API',
        version: '2.0.0',
        description: 'Task management service',
        globalPrefix: '/api/v1',
        servers: [{ url: 'https://api.example.com', description: 'Production' }],
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
    );

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Task API');
    expect(doc.info.version).toBe('2.0.0');
    expect(doc.servers).toEqual([{ url: 'https://api.example.com', description: 'Production' }]);
    expect(doc.components?.securitySchemes?.['bearerAuth']).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
    expect(doc.components?.schemas?.['Task']).toBeDefined();
    expect(doc.components?.schemas?.['CreateTaskDto']).toBeDefined();

    const pathItem = doc.paths['/api/v1/orgs/{orgId}/tasks'];
    expect(pathItem).toBeDefined();

    // GET operation
    const getOp = pathItem?.get;
    expect(getOp?.summary).toBe('List tasks');
    expect(getOp?.tags).toEqual(['Tasks']);
    // Auto-discovered path param + 2 expanded query params + 1 header param
    expect(getOp?.parameters).toHaveLength(4);
    expect(getOp?.parameters?.find((p) => p.name === 'orgId' && p.in === 'path')).toMatchObject({
      required: true,
      schema: { type: 'string' },
    });
    expect(getOp?.parameters?.find((p) => p.name === 'page' && p.in === 'query')).toMatchObject({
      required: true,
      description: 'Page number',
    });
    expect(getOp?.parameters?.find((p) => p.name === 'search' && p.in === 'query')).toMatchObject({
      required: false,
    });
    expect(
      getOp?.parameters?.find((p) => p.name === 'x-tenant-id' && p.in === 'header'),
    ).toMatchObject({
      required: true,
      description: 'Tenant identifier',
    });

    // POST operation
    const postOp = pathItem?.post;
    expect(postOp?.requestBody?.content['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/CreateTaskDto',
    });
    expect(postOp?.responses['201']?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/Task',
    });
    expect(postOp?.responses['400']?.description).toBe('Validation failed');
    expect(postOp?.security).toEqual([{ bearerAuth: [] }]);
  });

  it('renders Scalar UI HTML safely with escaped title and configuration', () => {
    const html = renderScalarHtml({
      jsonPath: '/openapi.json',
      title: 'My <Script> API',
      scalar: {
        theme: 'deepSpace',
        layout: 'modern',
        darkMode: true,
      },
    });

    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<title>My &lt;Script&gt; API</title>');
    expect(html).toContain('data-url="/openapi.json"');
    expect(html).toContain('@scalar/api-reference');
    expect(html).toContain('deepSpace');
    expect(html).toContain('darkMode');
  });
});
