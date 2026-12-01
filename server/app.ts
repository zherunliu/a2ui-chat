import express from 'express';
import { createChatRouter } from './chat-route';
import { handleWeatherAction } from './weather-action';
import type { Config } from './config';

export function createApp(config: Config) {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    const host = req.headers.host;
    const allowed = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`]);
    if (
      !host ||
      !allowed.has(host) ||
      (req.headers.origin && req.headers.origin !== `http://${host}`)
    ) {
      res.status(403).json({ error: '不允许此来源的请求。' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '8mb' }));
  app.get('/api/config', (_req, res) =>
    res.json({
      model: config.model,
      configured: Boolean(config.apiKey),
      webSupported: config.webSupported,
    }),
  );
  app.post('/api/ui-actions', handleWeatherAction);
  app.use('/api', createChatRouter(config));
  app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在。' }));
  app.use(
    (error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      const malformed =
        error instanceof SyntaxError ||
        (typeof error === 'object' &&
          error !== null &&
          'type' in error &&
          error.type === 'entity.too.large');
      res.status(malformed ? 400 : 500).json({
        error: malformed ? '请求内容过大或不是有效 JSON。' : '服务暂时不可用，请稍后重试。',
      });
    },
  );
  return app;
}
