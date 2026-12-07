import http from 'node:http';
import { createApp } from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { env } from './config/env.js';
import { attachWebSocketServer } from './realtime/wsServer.js';
import { startDueSoonScheduler } from './jobs/dueSoonJob.js';

async function start() {
  await connectDB();
  console.log('[DB] Connected to MongoDB');

  const app = createApp();
  const server = http.createServer(app);
  const wsControl = attachWebSocketServer(server);
  const dueSoonTimer = startDueSoonScheduler(60_000);

  server.listen(env.port, env.host, () => {
    console.log(`[Server] Listening on http://${env.host}:${env.port}`);
  });

  const shutdown = async (signal) => {
    console.log(`[Server] ${signal} received, shutting down gracefully...`);
    clearInterval(dueSoonTimer);
    wsControl.close();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
