import test from 'node:test';
import assert from 'node:assert/strict';
import { requestCompletion, chunkSchema, webEvents } from '../server/deepseek';

const config = {
  apiKey: 'test-key',
  model: 'deepseek-flash',
  port: 4317,
  production: false,
  webSupported: true,
  localReadGrants: [],
};

test('OpenAI SDK decodes SSE across UTF-8 byte boundaries and retains DeepSeek extension events', async () => {
  const payload = {
    choices: [
      {
        delta: { content: '中文' },
        server_tool_event: { type: 'call_started', call: { action: { type: 'search' } } },
        finish_reason: null,
      },
    ],
  };
  const data = new TextEncoder().encode(
    `data: ${JSON.stringify(payload)}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
  );
  const controller = new AbortController();
  const request: typeof fetch = async (url, init) => {
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions');
    assert.ok(init?.signal);
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.tools, [{ type: 'deepseek_web_search' }]);
    assert.deepEqual(body.thinking, { type: 'disabled' });
    return new Response(
      new ReadableStream({
        start(c) {
          for (const byte of data) c.enqueue(Uint8Array.of(byte));
          c.close();
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  };
  const stream = await requestCompletion(
    config,
    {
      stream: true,
      messages: [{ role: 'user', content: '搜索' }],
      tools: [{ type: 'deepseek_web_search' }],
    },
    controller.signal,
    request,
  );
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunkSchema.parse(chunk));
  assert.equal(chunks[0].choices[0].delta?.content, '中文');
  assert.equal(chunks[1].choices[0].finish_reason, 'stop');
  assert.deepEqual(webEvents(chunks[0].choices[0]), [
    { type: 'progress', message: '正在搜索网页' },
  ]);
});

test('OpenAI SDK returns decoded non-stream responses with native tool metadata', async () => {
  const result = {
    choices: [{ message: { content: 'Done', server_tool_calls: [{ index: 0, calls: [] }] } }],
  };
  const response = await requestCompletion(
    config,
    { messages: [{ role: 'user', content: 'Hi' }], stream: false },
    new AbortController().signal,
    async () => Response.json(result),
  );
  assert.deepEqual(response, result);
});
