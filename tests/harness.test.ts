import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { LLMClient } from '@yukino.js/yukino';
import { createReadTools } from '../server/read-tools';
import { runHarness } from '../server/harness';
import type { ChatEvent } from '../shared/chat-api';

const config = {
  apiKey: 'test',
  model: 'deepseek-flash',
  port: 4317,
  production: false,
  webSupported: true,
  localReadGrants: [],
};
const signal = () => new AbortController().signal;
const usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
};

test('registry is an explicit read-only allowlist and WebSearch is provider dependent', () => {
  const tools = createReadTools(config, signal(), () => {});
  assert.deepEqual(
    tools.map((t) => t.name),
    ['WebFetch', 'LocalRead', 'BrowserRead', 'WebSearch'],
  );
  assert.ok(tools.every((t) => t.category === 'read'));
  assert.equal(
    createReadTools({ ...config, webSupported: false }, signal(), () => {}).some(
      (t) => t.name === 'WebSearch',
    ),
    false,
  );
});

test('native Yukino WebFetch converts real HTTP HTML and shared budget prevents subsequent I/O', async (t) => {
  let hits = 0;
  const server = createServer((_req, res) => {
    hits++;
    res
      .writeHead(200, { 'Content-Type': 'text/html' })
      .end('<h1>Native fetch</h1><p>Actual content</p>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const tools = createReadTools(
    { ...config, agentLimits: { rounds: 3, calls: 1, timeoutMs: 60000 } },
    signal(),
    () => {},
  );
  const url = `http://127.0.0.1:${addr.port}/native`;
  const output = await tools[0].execute({ cwd: process.cwd() }, { url });
  assert.equal(output.isError, false);
  assert.match(output.output, /Native fetch\n=+/);
  const denied = await tools[1].execute({ cwd: process.cwd() }, { url });
  assert.equal(denied.isError, true);
  assert.match(denied.output, /预算/);
  assert.equal(hits, 1);
});

test('WebSearch sends only the public query and preserves actual search sources', async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const events: ChatEvent[] = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.tools, [{ type: 'deepseek_web_search' }]);
    assert.equal(body.messages.at(-1).content, 'Node.js official docs');
    assert.equal(body.messages.length, 2);
    return Response.json({
      choices: [
        {
          message: {
            content: 'Found docs',
            server_tool_calls: [
              {
                index: 0,
                calls: [
                  {
                    index: 0,
                    id: 's',
                    type: 'deepseek_web_search',
                    action: { type: 'search' },
                    status: 'completed',
                    sources: [{ url: 'https://nodejs.org/', title: 'Node.js' }],
                  },
                ],
              },
            ],
          },
        },
      ],
    });
  };
  const tool = createReadTools(config, signal(), (e) => events.push(e)).find(
    (t) => t.name === 'WebSearch',
  )!;
  const result = await tool.execute({ cwd: process.cwd() }, { query: 'Node.js official docs' });
  assert.equal(result.isError, false);
  assert.ok(events.some((e) => e.type === 'web' && e.sources[0]?.url === 'https://nodejs.org/'));
});

test('real Yukino loop pairs tool results, continues to final text and rejects unknown delegation', async () => {
  let rounds = 0;
  const client: LLMClient = {
    protocol: 'openai-compat',
    setSystemPrompt() {},
    async *stream(conversation, schemas) {
      assert.ok(schemas.every((s) => !JSON.stringify(s).includes('run_terminal')));
      if (++rounds === 1) {
        yield {
          type: 'tool_call_complete',
          toolId: 'forbidden',
          toolName: 'Agent',
          arguments: { prompt: 'delegate' },
        };
        yield { type: 'stream_end', stopReason: 'tool_use', usage };
      } else {
        assert.ok(conversation.getMessages().some((m) => m.toolResults?.some((r) => r.isError)));
        yield { type: 'text_delta', text: 'No delegation executed.' };
        yield { type: 'stream_end', stopReason: 'end_turn', usage };
      }
    },
  };
  let text = '';
  for await (const part of runHarness(
    config,
    [{ role: 'user', content: 'Investigate' }],
    'readonly',
    signal(),
    () => {},
    { client },
  ))
    text += part;
  assert.equal(text, 'No delegation executed.');
  assert.equal(rounds, 2);
});

test('cancellation propagates through Yukino and prevents tool execution', async () => {
  const abort = new AbortController();
  abort.abort(new Error('cancelled'));
  await assert.rejects(async () => {
    for await (const text of runHarness(
      config,
      [{ role: 'user', content: 'Hi' }],
      'readonly',
      abort.signal,
      () => {},
    ))
      void text;
  }, /cancelled/);
});

test('Yukino serializes registered tool schemas into the LLM HTTP tools field independently of the prompt', async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let requests = 0;
  globalThis.fetch = async (url, init) => {
    requests++;
    assert.equal(String(url), 'https://api.deepseek.com/chat/completions');
    const body = JSON.parse(String(init?.body));
    const schemas = body.tools as {
      type: string;
      function: {
        name: string;
        parameters: {
          type: string;
          properties: Record<string, { type: string }>;
          required: string[];
        };
      };
    }[];
    assert.deepEqual(
      schemas.map((tool) => tool.function.name),
      ['WebFetch', 'LocalRead', 'BrowserRead', 'WebSearch'],
    );
    assert.ok(
      schemas.every(
        (tool) => tool.type === 'function' && tool.function.parameters.type === 'object',
      ),
    );
    const fetch = schemas.find((tool) => tool.function.name === 'WebFetch')!.function;
    const search = schemas.find((tool) => tool.function.name === 'WebSearch')!.function;
    assert.equal(fetch.parameters.properties.url.type, 'string');
    assert.deepEqual(fetch.parameters.required, ['url']);
    assert.equal(search.parameters.properties.query.type, 'string');
    assert.deepEqual(search.parameters.required, ['query']);
    assert.doesNotMatch(body.messages[0].content, /WebFetch|WebSearch|BrowserRead|LocalRead/);
    return new Response(
      'data: {"choices":[{"delta":{"content":"Ready"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  };
  let answer = '';
  for await (const text of runHarness(
    config,
    [{ role: 'user', content: 'Hi' }],
    'Answer briefly.',
    signal(),
    () => {},
  ))
    answer += text;
  assert.equal(answer, 'Ready');
  assert.equal(requests, 1);
});
