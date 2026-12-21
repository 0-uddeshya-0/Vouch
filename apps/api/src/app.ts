/**
 * Builds the Fastify app (plugins, hooks, routes) without listening, so tests can
 * drive the real webhook path with `app.inject`.
 */

import { env } from '@vouch/config/env';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { verifySignature, checkIdempotency } from './middleware';
import { registerRawBodyCapture } from './middleware/raw-body';
import { prismaPlugin } from './plugins';
import { webhookRoutes, healthRoutes, installationRoutes } from './routes';

export async function buildApp(): Promise<FastifyInstance> {
  const server = Fastify({
    logger: {
      level: env.NODE_ENV === 'development' ? 'debug' : 'info',
      transport: env.NODE_ENV === 'development'
        ? { target: 'pino-pretty', options: { colorize: true } }
        : undefined,
    },
    bodyLimit: 10 * 1024 * 1024,
  });

  server.setErrorHandler((error: FastifyError, _request, reply) => {
    server.log.error(error);

    const isDevelopment = env.NODE_ENV === 'development';

    reply.code(error.statusCode || 500).send({
      error: error.name,
      message: isDevelopment ? error.message : 'Internal server error',
      ...(isDevelopment && { stack: error.stack }),
    });
  });

  server.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: 'Not Found',
      message: `Route ${request.method} ${request.url} not found`,
    });
  });

  await registerRawBodyCapture(server);

  await server.register(cors, {
      origin: env.NODE_ENV === 'development',
      credentials: true,
    });

  await server.register(prismaPlugin);
  await server.register(healthRoutes, { prefix: '' });

  server.addHook('preHandler', verifySignature);
  server.addHook('preHandler', checkIdempotency);
  await server.register(webhookRoutes, { prefix: '' });

  await server.register(installationRoutes, { prefix: '/api/v1' });

  return server;
}
