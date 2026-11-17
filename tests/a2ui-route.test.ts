import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { createChatRouter } from '../server/chat-route';
import { formExample } from '../src/lib/examples';
import { chatEventSchema } from '../shared/chat-api';

// Exercise real SDK decoding and Express transport, replacing only the remote provider.
for (const action of [false, true]) {
  test(`SDK chat route repairs ${action ? 'missing action' : 'invalid generated'} UI once without tools`, async (t) => {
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
      const body = JSON.parse(String(init?.body));
      requests.push(body);
      if (requests.length === 1)
        return Response.json({ choices: [{ message: { content: null } }] });
      if (body.stream) {
        const text = action ? '正在处理。' : '请填写。<a2ui-json>[{"bad":true}]</a2ui-json>';
        return new Response(
          `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
          { headers: { 'Content-Type': 'text/event-stream' } },
        );
      }
      return Response.json({
        choices: [{ message: { content: `<a2ui-json>${JSON.stringify(fixed)}</a2ui-json>` } }],
      });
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
        ...(action ? { surfaceId: 'example-form', surface: formExample() } : {}),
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
    assert.equal(requests.length, 3);
    assert.equal(requests[2].stream, false);
    assert.equal(requests[2].tools, undefined);
  });
}
