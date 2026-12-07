import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { connectDB } from './config/db.js';
import { AppError } from './utils/errors.js';
import authRoutes from './modules/auth/auth.routes.js';
import workspaceRoutes from './modules/workspaces/workspaces.routes.js';
import inviteRoutes from './modules/workspaces/invites.routes.js';
import boardRoutes from './modules/boards/boards.routes.js';
import notificationRoutes from './modules/notifications/notifications.routes.js';

export function createApp() {
  const app = express();

  const allowedOrigins = env.clientOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
          callback(null, true);
        } else {
          callback(new AppError(403, 'CORS origin not allowed', 'CORS_FORBIDDEN'));
        }
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      await connectDB();
    } catch {
      // handled below via dbReady check
    }
    const dbReady = mongoose.connection.readyState === 1;
    res.status(dbReady ? 200 : 503).json({
      ok: dbReady,
      service: 'taskboard-server',
      dbState: mongoose.connection.readyState,
      timestamp: new Date().toISOString(),
    });
  });

  // Ensure MongoDB connection in serverless runtimes (e.g. Vercel)
  app.use(async (_req, _res, next) => {
    try {
      await connectDB();
      next();
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/workspaces', workspaceRoutes);
  app.use('/api/invites', inviteRoutes);
  app.use('/api', boardRoutes);
  app.use('/api/notifications', notificationRoutes);

  app.use((_req, res) => {
    res.status(404).json({
      error: 'Route not found',
      code: 'NOT_FOUND',
    });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid identifier', code: 'INVALID_ID' });
    }
    if (err?.code === 11000) {
      return res.status(409).json({ error: 'Duplicate record', code: 'DUPLICATE_KEY' });
    }

    const status = err.statusCode || 500;
    if (status >= 500 && env.nodeEnv !== 'test') {
      console.error('[Server Error]', err);
    }
    return res.status(status).json({
      error: err.message || 'Internal server error',
      code: err.code || 'INTERNAL_ERROR',
      ...(err.details ? { details: err.details } : {}),
    });
  });

  return app;
}
