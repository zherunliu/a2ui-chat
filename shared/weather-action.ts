import { z } from 'zod';
import { a2uiActionSchema } from './a2ui-action';

export const WEATHER_ACTION = 'lookup_weather';
export const WEATHER_RESULT_PATH = '/weatherResult';
export const WEATHER_CITIES = {
  beijing: { label: '北京', latitude: 39.9042, longitude: 116.4074 },
  shanghai: { label: '上海', latitude: 31.2304, longitude: 121.4737 },
  shenzhen: { label: '深圳', latitude: 22.5431, longitude: 114.0579 },
};

export const weatherActionSchema = a2uiActionSchema
  .pick({ surfaceId: true })
  .extend({
    name: z.literal(WEATHER_ACTION),
    context: z
      .object({
        cityId: z.custom<keyof typeof WEATHER_CITIES>(
          (value) => typeof value === 'string' && Object.hasOwn(WEATHER_CITIES, value),
        ),
      })
      .strict(),
  })
  .strict();

export const weatherUpdateSchema = z.object({
  version: z.literal('v0.9'),
  updateDataModel: z.object({
    surfaceId: a2uiActionSchema.shape.surfaceId,
    path: z.literal(WEATHER_RESULT_PATH),
    value: z.string(),
  }),
});
