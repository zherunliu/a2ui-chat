import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createChatRouter } from '../server/chat-route';
import { formExample } from '../src/lib/examples';
import { chatEventSchema } from '../shared/chat-api';

// Exercise real SDK decoding and Express transport, replacing only the remote provider.
for (const action of [false, true]) {
  test(`Yukino chat route repairs ${action ? 'missing action' : 'invalid generated'} UI once without tools`, async (t) => {
    const originalFetch = globalThis.fetch;
    const requests: Record<string, unknown>[] = [];
    const fixed = action
      ? [
          {
            version: 'v0.9',
            updateDataModel: { surfaceId: 'example-form', path: '/status', value: 'Ready' },
          },
        ]
      : formExample();
    globalThis.fetch = async (_url, init) => {
      if (String(_url) === 'https://example.test/a2ui-evidence')
        return new Response('<h1>Evidence fact</h1>', { headers: { 'Content-Type': 'text/html' } });
      const body = JSON.parse(String(init?.body));
      requests.push(body);
      if (!action && requests.length === 1)
        return new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'fetch-evidence', type: 'function', function: { name: 'WebFetch', arguments: JSON.stringify({ url: 'https://example.test/a2ui-evidence' }) } }] }, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`,
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      const text =
        requests.length === (action ? 1 : 2)
          ? action
            ? '正在处理。'
            : '请填写。<a2ui-json>[{"bad":true}]</a2ui-json>'
          : `<a2ui-json>${JSON.stringify(fixed)}</a2ui-json>`;
      return new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    };
    const app = express();
    app.use(express.json());
    app.use(
      createChatRouter({
        apiKey: 'test-key',
        model: 'deepseek-flash',
        port: 0,
        production: false,
        webSupported: false,
        localReadGrants: [],
      }),
    );
    const server = app.listen(0, '127.0.0.1');
    t.after(async () => {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const response = await originalFetch(`http://127.0.0.1:${address.port}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [{ role: 'user', content: action ? '[UI_ACTION]\nshow_details' : '生成表单' }],
        ...(action
          ? {
              action: { name: 'show_details', surfaceId: 'example-form' },
              surfaceId: 'example-form',
              surface: formExample(),
            }
          : {}),
      }),
    });
    const events = (await response.text())
      .trim()
      .split('\n')
      .map((line) => chatEventSchema.parse(JSON.parse(line)));
    assert.equal(events.at(-1)?.type, 'done');
    assert.deepEqual(
      events.find((event) => event.type === 'ui'),
      { type: 'ui', messages: fixed },
    );
    assert.ok(
      events.some((event) => event.type === 'progress' && event.message === '正在修正界面'),
    );
    assert.ok(events.every((event) => event.type !== 'text' || !event.text.includes('a2ui-json')));
    assert.equal(requests.length, action ? 2 : 3);
    if (!action) assert.match(JSON.stringify(requests.at(-1)?.messages), /Evidence fact/);
    assert.equal(requests.at(-1)?.stream, true);
    assert.equal((requests.at(-1)?.tools as unknown[] | undefined)?.length ?? 0, 0);
  });
}

test('all valid UI blocks are emitted and invalid later blocks are repaired without losing earlier surfaces', async (t) => {
  const originalFetch = globalThis.fetch;
  const requests: Record<string, unknown>[] = [];
  const first = formExample();
  const second = JSON.parse(JSON.stringify(first).replaceAll('example-form', 'second-form'));
  const correction = JSON.parse(JSON.stringify(first).replaceAll('example-form', 'third-form'));
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    const text =
      requests.length === 1
        ? `<a2ui-json>${JSON.stringify(first)}</a2ui-json><a2ui-json>${JSON.stringify(second)}</a2ui-json><a2ui-json>[{"bad":true}]</a2ui-json>`
        : `<a2ui-json>${JSON.stringify(correction)}</a2ui-json>`;
    if (requests.length === 2)
      assert.match(JSON.stringify(requests.at(-1)?.messages), /Correct only the failing block/);
    return new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  };
  const app = express();
  app.use(express.json());
  app.use(
    createChatRouter({
      apiKey: 'test-key',
      model: 'deepseek-flash',
      port: 0,
      production: false,
      webSupported: false,
      localReadGrants: [],
    }),
  );
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const response = await originalFetch(`http://127.0.0.1:${address.port}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'Show all charts and components' }],
    }),
  });
  const events = (await response.text())
    .trim()
    .split('\n')
    .map((line) => chatEventSchema.parse(JSON.parse(line)));
  assert.deepEqual(
    events.filter((e) => e.type === 'ui').map((e) => e.messages),
    [first, second, correction],
  );
  assert.equal(events.at(-1)?.type, 'done');
  assert.equal(requests.length, 2);
  assert.ok(events.every((e) => e.type !== 'notice'));
});
