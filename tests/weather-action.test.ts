import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { Request, Response as ExpressResponse } from 'express';
import { handleWeatherAction } from '../server/weather-action';
import { WEATHER_ACTION, WEATHER_RESULT_PATH } from '../shared/weather-action';

async function requestWeather(cityId: string) {
  const req = { body: { name: WEATHER_ACTION, surfaceId: 'weather-card', context: { cityId } } };
  let status = 200;
  let body: unknown;
  const res = Object.assign(new EventEmitter(), {
    status(code: number) {
      status = code;
      return this;
    },
    json(value: unknown) {
      body = value;
    },
  });
  await handleWeatherAction(req as Request, res as unknown as ExpressResponse);
  return { status, body };
}

test('weather action maps the selected city to a fixed endpoint and patches only the original surface', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async (input: URL) => {
    assert.equal(input.origin + input.pathname, 'https://api.open-meteo.com/v1/forecast');
    assert.equal(input.searchParams.get('latitude'), '22.5431');
    assert.equal(input.searchParams.get('longitude'), '114.0579');
    assert.equal(input.searchParams.get('timezone'), 'Asia/Shanghai');
    return Response.json({
      current: {
        time: '2026-12-01T15:00',
        temperature_2m: 24.5,
        relative_humidity_2m: 60,
        wind_speed_10m: 9,
      },
    });
  });

  assert.equal((await requestWeather('https://example.com')).status, 400);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.deepEqual(await requestWeather('shenzhen'), {
    status: 200,
    body: {
      version: 'v0.9',
      updateDataModel: {
        surfaceId: 'weather-card',
        path: WEATHER_RESULT_PATH,
        value: '深圳 · 2026-12-01 15:00 · 气温 24.5 °C · 湿度 60% · 风速 9 km/h',
      },
    },
  });
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('weather action reports upstream failure without producing a result patch', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  assert.deepEqual(await requestWeather('beijing'), {
    status: 502,
    body: { error: '暂时无法获取天气，请重试。' },
  });
});
