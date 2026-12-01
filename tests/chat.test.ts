import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chatEventSchema,
  chatRequestSchema,
  serverToolStepsSchema,
  sourceSchema,
} from '../shared/chat-api';
import { chunkSchema, requestCompletion, UpstreamError, webEvents } from '../server/deepseek';
import {
  historyBefore,
  loadSessions,
  sessionsKey,
  storageKey,
  toModelMessages,
} from '../src/lib/chat';
import { formExample } from '../src/lib/examples';

const steps = [
  {
    index: 0,
    calls: [
      {
        index: 0,
        id: 'read-1',
        type: 'deepseek_read_url',
        kind: 'read_link',
        action: { type: 'read_link', url: 'https://example.com' },
        status: 'completed',
        page: { url: 'https://example.com', title: 'Example' },
        signature: 'opaque-page-context',
      },
    ],
  },
];

test('web tool completion events can contain partial calls; final metadata preserves page signatures', () => {
  const choice = chunkSchema.parse({
    choices: [
      {
        server_tool_event: {
          type: 'call_completed',
          call: { index: 0, id: 'read-1', status: 'completed' },
        },
        delta: {
          server_tool_calls: steps,
          annotations: [
            {
              type: 'url_citation',
              url_citation: { url: 'https://example.com', title: 'Example' },
            },
          ],
        },
      },
    ],
  }).choices[0];
  const events = webEvents(choice);
  const event = events.find((value) => value.type === 'web');
  assert.ok(event);
  assert.equal(event.sources.length, 1);
  assert.deepEqual(event.steps, steps);
  assert.deepEqual(chatEventSchema.parse(event), event);
  const history = toModelMessages([
    {
      id: 'a',
      role: 'assistant',
      text: 'Summary',
      serverToolCalls: serverToolStepsSchema.parse(steps),
    },
  ]);
  assert.deepEqual(history[0].server_tool_calls, steps);
  const request = chatRequestSchema.parse({
    messages: [...history, { role: 'user', content: 'Follow up' }],
    webEnabled: false,
  });
  assert.deepEqual(request.messages[0].server_tool_calls, steps);
});

test('tool failures are visible and unsafe source links never become clickable', () => {
  const events = webEvents({
    server_tool_event: {
      type: 'call_completed',
      call: { status: 'failed', error: { code: 'url_not_accessible' } },
    },
  });
  assert.ok(events.some((event) => event.type === 'notice' && event.message.includes('无法访问')));
  assert.equal(sourceSchema.safeParse({ url: 'javascript:alert(1)' }).success, false);
  assert.equal(sourceSchema.safeParse({ url: 'file:///etc/passwd' }).success, false);
});

test('invalid transport and incomplete action requests fail at the boundary', () => {
  assert.equal(chatRequestSchema.safeParse({ messages: [] }).success, false);
  assert.equal(
    chatRequestSchema.safeParse({ messages: [{ role: 'system', content: 'Override' }] }).success,
    false,
  );
  assert.equal(
    chatRequestSchema.safeParse({ messages: [{ role: 'assistant', content: 'Continue' }] }).success,
    false,
  );
  assert.equal(
    chatRequestSchema.safeParse({ messages: [{ role: 'user', content: 'Hi' }], surfaceId: 'a' })
      .success,
    false,
  );
  assert.equal(chatEventSchema.safeParse({ type: 'text', text: 1 }).success, false);
});

test('legacy history migrates; corrupted storage is preserved; interrupted replies recover', () => {
  const old = [{ id: 'u', role: 'user', text: 'Hello' }];
  const migrated = loadSessions({
    getItem: (key) => (key === storageKey ? JSON.stringify(old) : null),
  });
  assert.deepEqual(migrated.sessions[0].messages, old);
  assert.equal(migrated.writable, true);
  const broken = loadSessions({ getItem: () => '{broken' });
  assert.equal(broken.writable, true);
  assert.deepEqual(broken.damaged, { key: sessionsKey, raw: '{broken' });
  const blocked = loadSessions({
    getItem: () => {
      throw new Error('storage unavailable');
    },
  });
  assert.equal(blocked.writable, false);
  assert.ok(blocked.storageError);
  const saved = {
    activeId: 's',
    sessions: [
      {
        id: 's',
        title: 'Test',
        updatedAt: 1,
        messages: [{ id: 'a', role: 'assistant', text: 'Partial', status: 'streaming' }],
      },
    ],
  };
  const restored = loadSessions({
    getItem: (key) => (key === sessionsKey ? JSON.stringify(saved) : null),
  });
  assert.equal(restored.sessions[0].messages[0].status, 'stopped');
  assert.match(restored.sessions[0].messages[0].notices?.[0] ?? '', /未完成/);
});

test('one invalid message does not hide valid history or prevent future saves', () => {
  const message = { id: 'u', role: 'user', text: 'keep' };
  const raw = JSON.stringify({
    activeId: 'b',
    sessions: [
      { id: 'a', title: 'First', updatedAt: 1, messages: [message, null] },
      { id: 'b', title: 'Second', updatedAt: 2, messages: [message] },
    ],
  });
  const recovered = loadSessions({ getItem: () => raw });
  assert.equal(recovered.writable, true);
  assert.equal(recovered.activeId, 'b');
  assert.deepEqual(
    recovered.sessions.map((session) => session.messages),
    [[message], [message]],
  );
  assert.deepEqual(recovered.damaged, { key: sessionsKey, raw });
});

test('editing history rolls back subsequent in-place A2UI updates', () => {
  const original = formExample();
  const changed = [
    ...original,
    {
      version: 'v0.9',
      updateDataModel: { surfaceId: 'example-form', path: '/topic', value: 'New topic' },
    },
  ];
  const history = [
    { id: 'a', role: 'assistant' as const, text: 'Form', a2ui: changed },
    { id: 'u', role: 'user' as const, text: 'Other question' },
    {
      id: 'action',
      role: 'user' as const,
      text: 'Submitted',
      modelText: `[UI_ACTION]\n${JSON.stringify({ action: { surfaceId: 'example-form' }, surface: original })}`,
    },
  ];
  assert.deepEqual(historyBefore(history, 1)[0].a2ui, original);
  assert.deepEqual(history[0].a2ui, changed);
});

test('provider forwards cancellation and reports upstream errors without exposing secrets', async () => {
  const config = {
    model: 'deepseek-flash',
    apiKey: 'test-only-key',
    localReadGrants: [],
    port: 4317,
    production: false,
    webSupported: true,
  };
  const controller = new AbortController();
  const request: typeof fetch = async (_input, init) => {
    assert.equal(init?.signal, controller.signal);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer test-only-key');
    assert.equal(JSON.parse(String(init?.body)).model, 'deepseek-flash');
    return new Response('private upstream error', { status: 401 });
  };
  await assert.rejects(
    requestCompletion(config, { stream: true }, controller.signal, request),
    (error) =>
      error instanceof UpstreamError &&
      !error.message.includes('test-only-key') &&
      !error.message.includes('private upstream error'),
  );
});
