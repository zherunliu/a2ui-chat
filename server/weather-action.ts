import type { Request, Response } from 'express';
import { z } from 'zod';
import { WEATHER_CITIES, WEATHER_RESULT_PATH, weatherActionSchema } from '../shared/weather-action';

const forecastSchema = z.object({
  current: z.object({
    time: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    temperature_2m: z.number().finite(),
    relative_humidity_2m: z.number().min(0).max(100),
    wind_speed_10m: z.number().finite().nonnegative(),
  }),
});

export async function handleWeatherAction(req: Request, res: Response) {
  const action = weatherActionSchema.safeParse(req.body);
  if (!action.success) {
    res.status(400).json({ error: '天气查询动作或城市参数无效。' });
    return;
  }

  const { surfaceId, context } = action.data;
  const city = WEATHER_CITIES[context.cityId];
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(city.latitude),
    longitude: String(city.longitude),
    current: 'temperature_2m,relative_humidity_2m,wind_speed_10m',
    timezone: 'Asia/Shanghai',
  }).toString();

  const controller = new AbortController();
  const abort = () => controller.abort();
  res.on('close', abort);
  const timeout = AbortSignal.timeout(8000);
  try {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, timeout]),
    });
    if (!response.ok) throw new Error('Open-Meteo request failed');
    const { current } = forecastSchema.parse(await response.json());
    const localTime = current.time.replace('T', ' ');
    res.json({
      version: 'v0.9',
      updateDataModel: {
        surfaceId,
        path: WEATHER_RESULT_PATH,
        value: `${city.label} · ${localTime} · 气温 ${current.temperature_2m} °C · 湿度 ${current.relative_humidity_2m}% · 风速 ${current.wind_speed_10m} km/h`,
      },
    });
  } catch {
    if (controller.signal.aborted) return;
    res.status(timeout.aborted ? 504 : 502).json({
      error: timeout.aborted ? '天气查询超时，请重试。' : '暂时无法获取天气，请重试。',
    });
  } finally {
    res.off('close', abort);
  }
}
