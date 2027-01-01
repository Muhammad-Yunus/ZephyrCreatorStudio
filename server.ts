import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { seedDatabase } from './server/seed';
import { apiRouter } from './server/routes';

import { log } from './server/logger';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

process.on('unhandledRejection', (reason) => {
  log('ERROR', 'process', 'Unhandled promise rejection', {
    error: reason instanceof Error ? reason.message : String(reason),
  });
});

process.on('uncaughtException', (err) => {
  log('ERROR', 'process', 'Uncaught exception', {
    error: err.message,
    stack: err.stack,
  });
});

async function startServer() {
  // Ensure SQLite database is seeded with the reference zephyr_pro_micro_app project
  seedDatabase();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  // Mount REST API
  app.use('/api', apiRouter);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'Not found' });
          return;
        }
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  // Final Express error guard so API failures always return clean JSON
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    log('ERROR', 'express', 'Unhandled Express middleware error', {
      method: req.method,
      path: req.originalUrl,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Internal server error' });
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    log('INFO', 'server', `Zephyr Creator Studio listening on http://localhost:${PORT}`, {
      env: isProduction ? 'production' : 'development',
      port: PORT,
    });
  });

  const shutdown = (signal: string) => {
    log('INFO', 'server', `Received ${signal}, shutting down gracefully`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  log('ERROR', 'server', 'Failed to start server', {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  process.exit(1);
});
