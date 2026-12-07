import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { APP_NAME, DEFAULT_PORT, LISTEN_HOST, SHUTDOWN_TIMEOUT_MS } from './constants/server.ts';
import { createShutdownHandler } from './lib/shutdown.ts';
import { listProviders } from './providers/index.ts';

const app = createApp(listProviders());
const port = Number(process.env.PORT ?? DEFAULT_PORT);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`${APP_NAME} listening on http://${LISTEN_HOST}:${info.port}`);
});

const shutdown = createShutdownHandler(server, {
  timeoutMs: SHUTDOWN_TIMEOUT_MS,
  exit: (code) => process.exit(code),
});
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
