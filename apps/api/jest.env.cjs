Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  REDIS_URL: 'redis://localhost:6379',
  GITHUB_APP_ID: '1',
  GITHUB_PRIVATE_KEY: 'test-key',
  GITHUB_WEBHOOK_SECRET: 'test-webhook-secret',
});
