import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import type Database from 'better-sqlite3';
import { createAuthRouter } from './routes/auth.ts';
import { createQuizzesRouter } from './routes/quizzes.ts';
import { createExamsRouter } from './routes/exams.ts';
import { createProctoringRouter } from './routes/proctoring.ts';
import {
  createAccessibilityRouter,
  createAdminRouter,
  createAnalyticsRouter,
  createNotificationsRouter,
} from './routes/platform.ts';

export function createApp(db: Database.Database) {
  const app = express();

  app.set('trust proxy', 1);

  // Security headers scoped to /api so Vite dev scripts and iframe auth/referrer headers on HTML remain clean
  app.use(
    '/api',
    helmet({
      frameguard: false,
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
      crossOriginResourcePolicy: false,
      originAgentCluster: false,
    })
  );

  // Strict origin-checked CORS on /api (never wildcard '*' on authenticated APIs)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = new Set<string>(
      [process.env.APP_URL, 'http://localhost:3000', 'http://127.0.0.1:3000'].filter(
        (v): v is string => Boolean(v)
      )
    );
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (host) {
      allowedOrigins.add(`https://${host}`);
      allowedOrigins.add(`http://${host}`);
    }

    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.use('/api', express.json({ limit: '1mb' }));

  // Health check endpoint
  app.get('/api/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      return res.json({
        status: 'ok',
        service: 'AccessiQuiz AI',
        timestamp: new Date().toISOString(),
        database: 'connected',
      });
    } catch {
      return res.status(503).json({ status: 'degraded', database: 'disconnected' });
    }
  });

  // Versioned REST API v1
  app.use('/api/v1/auth', createAuthRouter(db));
  app.use('/api/v1/quizzes', createQuizzesRouter(db));
  app.use('/api/v1/exams', createExamsRouter(db));
  app.use('/api/v1/proctoring', createProctoringRouter(db));
  app.use('/api/v1/analytics', createAnalyticsRouter(db));
  app.use('/api/v1/accessibility', createAccessibilityRouter(db));
  app.use('/api/v1/notifications', createNotificationsRouter(db));
  app.use('/api/v1/admin', createAdminRouter(db));

  // Unmatched API routes return clean JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Centralized exception handler (never leaks raw stack traces to clients)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[AccessiQuiz API Error]', err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
  });

  return app;
}
