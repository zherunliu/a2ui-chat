import test from 'node:test';
import assert from 'node:assert/strict';
import { createA2uiStreamFilter, parseA2uiBlock } from '../src/lib/a2ui/extract';
import { chartExample, formExample } from '../src/lib/examples';
import { readLines } from '../shared/stream';
import { toModelMessages, actionText } from '../src/lib/chat';

test('all chart variants and bound form use valid A2UI messages', () => {
  for (const messages of [
    chartExample('bar'),
    chartExample('line'),
    chartExample('area'),
    chartExample('pie'),
    formExample(),
  ]) {
    const parsed = parseA2uiBlock(JSON.stringify(messages));
    assert.equal(parsed.error, undefined);
    assert.deepEqual(parsed.messages, messages);
  }
});
test('UI tags never leak into streamed text, at every possible split', () => {
  const json = JSON.stringify(chartExample());
  const raw = `开始。<a2ui-json>${json}</a2ui-json>结束。`;
  for (let i = 0; i <= raw.length; i++) {
    const filter = createA2uiStreamFilter();
    const first = filter.push(raw.slice(0, i));
    const second = filter.push(raw.slice(i));
    assert.equal((first.text ?? '') + (second.text ?? '') + filter.flush(), '开始。结束。');
    assert.deepEqual([...first.blocks, ...second.blocks], [json]);
  }
});
test('invalid JSON and protocol fail explicitly; unfinished UI remains detectable', () => {
  assert.ok(parseA2uiBlock('not json').error);
  assert.ok(parseA2uiBlock('[{"hello":true}]').error);
  const filter = createA2uiStreamFilter();
  assert.equal(filter.push('你好<a2ui-json>[{').text, '你好');
  assert.equal(filter.flush(), '<a2ui-json>[{');
});
test('stream line parser preserves UTF-8 characters split at every byte', async () => {
  const bytes = new TextEncoder().encode('data: {"text":"中文"}\r\n\ndata: [DONE]\n');
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (const byte of bytes) c.enqueue(new Uint8Array([byte]));
      c.close();
    },
  });
  const lines = [];
  for await (const line of readLines(stream)) lines.push(line);
  assert.deepEqual(lines, ['data: {"text":"中文"}', '', 'data: [DONE]']);
});
test('follow-ups retain UI context and actions contain edited form values', () => {
  const ui = formExample();
  assert.match(
    toModelMessages([{ id: 'a', role: 'assistant', text: '请填写', a2ui: ui }])[0].content,
    /<a2ui-json>/,
  );
  const action = {
    name: 'create_plan',
    surfaceId: 'example-form',
    sourceComponentId: 'submit',
    timestamp: new Date().toISOString(),
    context: { topic: 'TLS', minutes: '45' },
  };
  const value = actionText(action, ui);
  assert.match(value, /TLS/);
  assert.match(value, /45/);
  assert.equal(
    toModelMessages([{ id: 'u', role: 'user', text: '已提交', modelText: value }])[0].content,
    value,
  );
});

import { validateBlock } from '../src/lib/a2ui/validate';
test('new replies require their own surfaces; actions cannot alter other surfaces', () => {
  const messages = formExample();
  assert.equal(validateBlock(JSON.stringify(messages)).error, undefined);
  assert.ok(validateBlock(JSON.stringify(messages.slice(1))).error);
  const update = [
    {
      version: 'v0.9',
      updateDataModel: { surfaceId: 'example-form', path: '/', value: { topic: 'TLS' } },
    },
  ];
  assert.equal(validateBlock(JSON.stringify(update), 'example-form').error, undefined);
  assert.ok(validateBlock(JSON.stringify(update), 'another-surface').error);
  assert.ok(validateBlock(JSON.stringify(messages), 'example-form').error);
});

test('catalog validation rejects unknown components, missing fields, cycles and unattached content', () => {
  for (const example of [
    chartExample('bar'),
    chartExample('line'),
    chartExample('area'),
    chartExample('pie'),
    formExample(),
  ]) {
    assert.equal(validateBlock(JSON.stringify(example)).error, undefined);
  }
  const invalid = (components: unknown[]) =>
    validateBlock(
      JSON.stringify([
        formExample()[0],
        { version: 'v0.9', updateComponents: { surfaceId: 'example-form', components } },
      ]),
    ).error;
  assert.ok(invalid([{ id: 'root', component: 'Unknown' }]));
  assert.ok(invalid([{ id: 'root', component: 'Text' }]));
  assert.ok(invalid([{ id: 'root', component: 'Column', children: ['root'] }]));
  assert.ok(invalid([{ id: 'root', component: 'Column', children: ['missing'] }]));
  assert.ok(
    invalid([
      { id: 'root', component: 'Text', text: 'Hello' },
      { id: 'plan', component: 'Text', text: 'Hidden plan' },
    ]),
  );
  const previous = [
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: 'test',
        components: [
          { id: 'root', component: 'Column', children: ['title'] },
          { id: 'title', component: 'Text', text: 'Old' },
        ],
      },
    },
  ];
  const update = [
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: 'test',
        components: [{ id: 'title', component: 'Text', text: 'New' }],
      },
    },
  ];
  assert.equal(validateBlock(JSON.stringify(update), 'test', previous).error, undefined);
});

test('literal A2UI tags and escaped quotes in JSON strings survive every chunk boundary', () => {
  const messages = formExample();
  const data = messages[2].updateDataModel!;
  data.value = { topic: 'Literal </a2ui-json> and "quoted" \\ text', minutes: '30' };
  const json = JSON.stringify(messages);
  const reply = `Before<a2ui-json>${json}</a2ui-json>After`;
  for (let index = 0; index <= reply.length; index++) {
    const filter = createA2uiStreamFilter();
    const first = filter.push(reply.slice(0, index));
    const second = filter.push(reply.slice(index));
    assert.deepEqual([...first.blocks, ...second.blocks], [json]);
    assert.equal((first.text ?? '') + (second.text ?? '') + filter.flush(), 'BeforeAfter');
  }
});

import complexUi from './fixtures/complex-a2ui.json';
import { extractA2ui } from '../src/lib/a2ui/extract';
test('complex generated dashboard with Accordion children passes the same catalog used to render it', () => {
  const result = validateBlock(JSON.stringify(complexUi));
  assert.equal(result.error, undefined);
  const components = result.messages!.flatMap((m) =>
    'updateComponents' in m ? m.updateComponents.components : [],
  );
  assert.equal(components.length, 63);
  assert.ok(components.some((c) => c.component === 'Accordion'));
  assert.equal(components.filter((c) => c.component === 'Chart').length, 4);
});

test('plain-string shadcn child/trigger references are traversed and still reject missing children and cycles', () => {
  const create = {
    version: 'v0.9',
    createSurface: { surfaceId: 'refs', catalogId: 'urn:a2ui-chat:shadcn:v0.9' },
  };
  const check = (components: unknown[]) =>
    validateBlock(
      JSON.stringify([
        create,
        { version: 'v0.9', updateComponents: { surfaceId: 'refs', components } },
      ]),
    );
  const components = [
    { id: 'root', component: 'Column', children: ['accordion', 'popover'] },
    { id: 'accordion', component: 'Accordion', items: [{ title: 'Details', child: 'body' }] },
    { id: 'body', component: 'Text', text: 'root' },
    { id: 'popover', component: 'Popover', trigger: 'trigger', child: 'content' },
    { id: 'trigger', component: 'Text', text: 'Open' },
    { id: 'content', component: 'Text', text: 'Content' },
  ];
  assert.equal(check(components).error, undefined);
  assert.match(
    check(components.filter((c) => c.id !== 'body')).error!,
    /Missing referenced component body/,
  );
  const cyclic = structuredClone(components);
  cyclic[1].items = [{ title: 'Details', child: 'root' }];
  assert.match(check(cyclic).error!, /cycle/);
});

test('all UI blocks are extracted and subsequent blocks can update surfaces created in this reply', () => {
  const first = formExample();
  const second = [
    {
      version: 'v0.9',
      updateDataModel: { surfaceId: 'example-form', path: '/topic', value: 'Second block' },
    },
  ];
  const raw = `Before<a2ui-json>${JSON.stringify(first)}</a2ui-json>Between<a2ui-json>${JSON.stringify(second)}</a2ui-json>After`;
  const result = extractA2ui(raw);
  assert.equal(result.cleanText, 'BeforeBetweenAfter');
  assert.deepEqual(result.messages, [...first, ...second]);
  assert.equal(validateBlock(JSON.stringify(second), undefined, first).error, undefined);
});
