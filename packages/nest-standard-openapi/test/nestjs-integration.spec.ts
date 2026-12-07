import 'reflect-metadata';
import { Body, Controller, Delete, Get, Module, Param, Post, Query } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  clearRegisteredSchemas,
  registerSchema,
  StandardApiBody,
  StandardApiExclude,
  StandardApiHeader,
  StandardApiOperation,
  StandardApiParam,
  StandardApiQuery,
  StandardApiResponse,
  StandardApiTags,
  StandardOpenApiBuilder,
  StandardOpenApiModule,
  StandardOpenApiService,
  withOpenApiMeta,
} from '../src/index.js';

const UserSchema = withOpenApiMeta(
  z.object({
    id: z.string(),
    email: z.string().email(),
    name: z.string(),
  }),
  { id: 'User', description: 'A registered user' },
);

const CreateUserSchema = withOpenApiMeta(
  z.object({
    email: z.string().email(),
    name: z.string().min(2),
  }),
  { id: 'CreateUserInput' },
);

const ListUsersQuerySchema = z.object({
  page: z.number().int().min(1).optional(),
  limit: z.number().int().max(100).optional(),
  search: z.string().describe('Filter by name or email').optional(),
});

const ApiErrorSchema = registerSchema(
  'ApiError',
  z.object({
    statusCode: z.number(),
    message: z.string(),
  }),
);

@StandardApiTags('Users')
@Controller('users')
class UsersController {
  @Get()
  @StandardApiOperation({
    summary: 'List all users',
    description: 'Returns a paginated list of users',
    operationId: 'users_list',
  })
  @StandardApiQuery(ListUsersQuerySchema)
  @StandardApiHeader('x-request-id', z.string().uuid(), {
    description: 'Correlation ID',
    required: false,
  })
  @StandardApiResponse(200, z.array(UserSchema), { description: 'Paginated users' })
  list(@Query() _query: Record<string, unknown>) {
    return [{ id: '1', email: 'ada@example.com', name: 'Ada' }];
  }

  @Get(':id')
  @StandardApiOperation({ summary: 'Get user by ID' })
  @StandardApiParam('id', z.string().uuid(), { description: 'User UUID' })
  @StandardApiResponse(200, UserSchema)
  @StandardApiResponse(404, ApiErrorSchema, { description: 'User not found' })
  findOne(@Param('id') id: string) {
    return { id, email: 'ada@example.com', name: 'Ada' };
  }

  @Post()
  @StandardApiOperation({
    summary: 'Create a user',
    security: [{ bearerAuth: [] }],
  })
  @StandardApiBody(CreateUserSchema, {
    description: 'User creation payload',
    example: { email: 'ada@example.com', name: 'Ada Lovelace' },
  })
  @StandardApiResponse(201, UserSchema, { description: 'User created' })
  @StandardApiResponse(400, ApiErrorSchema, { description: 'Invalid input' })
  create(@Body() body: Record<string, unknown>) {
    return { id: '2', ...body };
  }

  @Delete(':id')
  @StandardApiExclude()
  internalDelete(@Param('id') _id: string) {
    return { deleted: true };
  }
}

@StandardApiExclude()
@Controller('internal')
class InternalController {
  @Get('metrics')
  metrics() {
    return { ok: true };
  }
}

describe('NestJS HTTP Integration (StandardOpenApiModule + Scalar UI)', () => {
  afterEach(() => {
    clearRegisteredSchemas();
  });

  it('serves OpenAPI 3.1.0 JSON at /openapi.json and Scalar UI at /docs', async () => {
    @Module({
      imports: [
        StandardOpenApiModule.forRoot({
          title: 'Users Microservice',
          version: '1.2.3',
          description: 'Standard Schema powered NestJS API',
          servers: [{ url: 'http://localhost:3000', description: 'Local' }],
          securitySchemes: {
            bearerAuth: {
              type: 'http',
              scheme: 'bearer',
              bearerFormat: 'JWT',
            },
          },
          scalar: {
            theme: 'purple',
            layout: 'modern',
            darkMode: true,
          },
        }),
      ],
      controllers: [UsersController, InternalController],
    })
    class TestAppModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [TestAppModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      // Verify real Nest controller route still works
      const usersRes = await request(app.getHttpServer()).get('/users').expect(200);
      expect(usersRes.body).toHaveLength(1);

      // Verify GET /openapi.json
      const jsonRes = await request(app.getHttpServer())
        .get('/openapi.json')
        .expect(200)
        .expect('Content-Type', /application\/json/);

      const doc = jsonRes.body;
      expect(doc.openapi).toBe('3.1.0');
      expect(doc.info).toMatchObject({
        title: 'Users Microservice',
        version: '1.2.3',
        description: 'Standard Schema powered NestJS API',
      });
      expect(doc.servers).toEqual([{ url: 'http://localhost:3000', description: 'Local' }]);

      // Paths
      expect(doc.paths['/users']).toBeDefined();
      expect(doc.paths['/users/{id}']).toBeDefined();
      // Excluded controller & excluded method must NOT appear
      expect(doc.paths['/internal/metrics']).toBeUndefined();
      expect(doc.paths['/users/{id}'].delete).toBeUndefined();

      // GET /users
      const listOp = doc.paths['/users'].get;
      expect(listOp.tags).toEqual(['Users']);
      expect(listOp.summary).toBe('List all users');
      expect(listOp.operationId).toBe('users_list');
      expect(listOp.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'page', in: 'query', required: false }),
          expect.objectContaining({ name: 'limit', in: 'query', required: false }),
          expect.objectContaining({
            name: 'search',
            in: 'query',
            description: 'Filter by name or email',
          }),
          expect.objectContaining({
            name: 'x-request-id',
            in: 'header',
            description: 'Correlation ID',
          }),
        ]),
      );

      // GET /users/{id}
      const getByIdOp = doc.paths['/users/{id}'].get;
      expect(getByIdOp.parameters).toEqual([
        expect.objectContaining({
          name: 'id',
          in: 'path',
          required: true,
          description: 'User UUID',
        }),
      ]);
      expect(getByIdOp.responses['200'].content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/User',
      });
      expect(getByIdOp.responses['404'].description).toBe('User not found');
      expect(getByIdOp.responses['404'].content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/ApiError',
      });

      // POST /users
      const createOp = doc.paths['/users'].post;
      expect(createOp.security).toEqual([{ bearerAuth: [] }]);
      expect(createOp.requestBody.required).toBe(true);
      expect(createOp.requestBody.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/CreateUserInput',
      });
      expect(createOp.requestBody.content['application/json'].example).toEqual({
        email: 'ada@example.com',
        name: 'Ada Lovelace',
      });
      expect(createOp.responses['201'].description).toBe('User created');
      expect(createOp.responses['400'].description).toBe('Invalid input');

      // Components
      expect(doc.components.schemas.User).toMatchObject({
        type: 'object',
        description: 'A registered user',
      });
      expect(doc.components.schemas.CreateUserInput).toMatchObject({
        type: 'object',
      });
      expect(doc.components.schemas.ApiError).toMatchObject({
        type: 'object',
      });
      expect(doc.components.securitySchemes.bearerAuth).toMatchObject({
        type: 'http',
        scheme: 'bearer',
      });

      // Verify GET /docs returns Scalar HTML
      const docsRes = await request(app.getHttpServer())
        .get('/docs')
        .expect(200)
        .expect('Content-Type', /text\/html/);

      expect(docsRes.text).toContain('<!doctype html>');
      expect(docsRes.text).toContain('<title>Users Microservice</title>');
      expect(docsRes.text).toContain('data-url="/openapi.json"');
      expect(docsRes.text).toContain('@scalar/api-reference');
      expect(docsRes.text).toContain('purple');

      // Verify StandardOpenApiService exposes the document
      const service = app.get(StandardOpenApiService);
      expect(service.getDocument()?.openapi).toBe('3.1.0');
      expect(service.getDocument()?.info.title).toBe('Users Microservice');

      // Verify StandardOpenApiBuilder.createDocument(app, config) also works directly
      const manualDoc = StandardOpenApiBuilder.createDocument(app, {
        title: 'Manual Doc',
        version: '1.0.0',
      });
      expect(manualDoc.openapi).toBe('3.1.0');
      expect(manualDoc.paths['/users']).toBeDefined();
      expect(manualDoc.paths['/users/{id}']).toBeDefined();
    } finally {
      await app.close();
    }
  });

  it('supports custom docsPath and jsonPath', async () => {
    @Module({
      imports: [
        StandardOpenApiModule.forRoot({
          title: 'Custom Paths API',
          version: '1.0.0',
          docsPath: '/reference',
          jsonPath: '/spec/openapi.json',
        }),
      ],
      controllers: [UsersController],
    })
    class CustomPathsModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [CustomPathsModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      await request(app.getHttpServer()).get('/spec/openapi.json').expect(200);
      const htmlRes = await request(app.getHttpServer()).get('/reference').expect(200);
      expect(htmlRes.text).toContain('data-url="/spec/openapi.json"');
    } finally {
      await app.close();
    }
  });

  it('does not mount routes when enabled: false', async () => {
    @Module({
      imports: [
        StandardOpenApiModule.forRoot({
          title: 'Disabled API',
          version: '1.0.0',
          enabled: false,
        }),
      ],
      controllers: [UsersController],
    })
    class DisabledModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [DisabledModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    await app.init();

    try {
      await request(app.getHttpServer()).get('/openapi.json').expect(404);
      await request(app.getHttpServer()).get('/docs').expect(404);
    } finally {
      await app.close();
    }
  });
});
