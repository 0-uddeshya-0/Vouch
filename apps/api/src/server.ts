/**
 * Vouch API Server
 * Fastify webhook server and API
 */

import { env } from '@vouch/config/env';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';

let server: FastifyInstance | undefined;

async function gracefulShutdown(signal: string): Promise<void> {
  server?.log.info(`Received ${signal}. Starting graceful shutdown...`);
  await server?.close();
  process.exit(0);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection', reason);
  process.exit(1);
});

async function start(): Promise<void> {
  try {
    server = await buildApp();

    const address = await server.listen({
      port: env.PORT,
      host: '0.0.0.0',
    });

    server.log.info(`Server listening at ${address}`);
    server.log.info(`Environment: ${env.NODE_ENV}`);
    server.log.info(`Webhook endpoint: ${address}/webhooks/github`);
    server.log.info(`Health check: ${address}/health`);
  } catch (error) {
    console.error('Server failed to start', error);
    process.exit(1);
  }
}

start();
