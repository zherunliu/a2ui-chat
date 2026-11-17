import express from 'express';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app';
import { config } from './config';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = createApp(config);
const server = createHttpServer(app);
let closeVite: (() => Promise<void>) | undefined;
if (config.production) {
  app.use(express.static(path.join(root, 'dist')));
  app.get('/{*path}', (_req, res) => res.sendFile(path.join(root, 'dist/index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
  closeVite = () => vite.close();
}
server.once('error', (error: NodeJS.ErrnoException) => {
  console.error(
    `无法启动服务（${error.code ?? 'unknown'}），请检查端口 ${config.port} 是否已占用。`,
  );
  void closeVite?.();
  process.exitCode = 1;
});
server.listen(config.port, '127.0.0.1', () =>
  console.log(
    `A2UI Chat http://127.0.0.1:${config.port} · ${config.model} · key ${config.apiKey ? 'configured' : 'missing'}`,
  ),
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
    void closeVite?.();
  });
}
