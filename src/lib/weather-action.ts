import type { A2uiClientAction } from '@a2ui/web_core/v0_9';
import { z } from 'zod';
import { weatherUpdateSchema } from '../../shared/weather-action';

export async function lookupWeather(action: A2uiClientAction, signal: AbortSignal) {
  const response = await fetch('/api/ui-actions', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: action.name,
      surfaceId: action.surfaceId,
      context: action.context,
    }),
  });
  if (!response.ok) {
    const result = z
      .object({ error: z.string() })
      .safeParse(await response.json().catch(() => null));
    throw new Error(result.success ? result.data.error : '天气查询失败，请重试。');
  }
  const result = weatherUpdateSchema.safeParse(await response.json().catch(() => null));
  if (!result.success || result.data.updateDataModel.surfaceId !== action.surfaceId) {
    throw new Error('天气结果格式无效，请重试。');
  }
  return result.data;
}
