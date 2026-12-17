import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { initDatabase } from './server/db.ts';
import { createApp } from './server/app.ts';

function resolvePort(): number {
  const portArgIdx = process.argv.indexOf('--port');
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const parsed = Number(process.argv[portArgIdx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const positionalArg = process.argv[2];
  if (positionalArg && /^\d+$/.test(positionalArg)) {
    const parsed = Number(positionalArg);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  const envPort = Number(process.env.PORT);
  if (Number.isFinite(envPort) && envPort > 0) return envPort;
  return 3000;
}

const PORT = resolvePort();
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const db = initDatabase();
  const app = createApp(db);
  const httpServer = http.createServer(app);
  let viteServer: ViteDevServer | null = null;

  if (!IS_PROD) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        // Attach Vite's WS server to httpServer on PORT so Vite 8 does not default
        // /@vite/client to an unexposed port (24678) behind reverse proxies.
        ws: { server: httpServer },
        watch: disableHmr ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(500).send('Production build not found. Run npm run build first.');
      }
    });
  }

  await new Promise<void>((resolve) => {
    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(
        `[AccessiQuiz AI] Server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`
      );
      resolve();
    });
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[AccessiQuiz AI] Received ${signal}, shutting down gracefully...`);

    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 1500);
    forceTimer.unref();

    try {
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      if (viteServer) {
        await viteServer.close();
      }
      db.close();
    } catch {
      // Ignore cleanup errors during shutdown
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGHUP', () => void shutdown('SIGHUP'));
}

bootstrap().catch((err) => {
  console.error('[AccessiQuiz AI] Fatal startup error:', err);
  process.exit(1);
});
