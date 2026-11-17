import test from 'node:test';
import assert from 'node:assert/strict';
import { surfaceMessages, replaceSurfaceMessages } from '../src/lib/a2ui/action';
import { validateSurfaceSnapshot } from '../src/lib/a2ui/validate';
import { validateStructure } from '../src/lib/a2ui/structure';
import { buildA2uiActionPrompt } from '../shared/a2ui-action';
import { chatRequestSchema } from '../shared/chat-api';
import { formExample } from '../src/lib/examples';
import { historyBefore } from '../src/lib/chat';

const original = formExample();
const second = JSON.parse(JSON.stringify(original).replaceAll('example-form', 'second-form'));

test('action snapshots and history rollback preserve sibling surfaces', () => {
  const combined = [...original, ...second];
  assert.deepEqual(surfaceMessages(combined, 'example-form'), original);
  const update = {
    version: 'v0.9',
    updateDataModel: { surfaceId: 'example-form', path: '/topic', value: 'Changed' },
  };
  const changed = replaceSurfaceMessages(combined, 'example-form', [...original, update]);
  assert.deepEqual(surfaceMessages(changed, 'second-form'), second);
  const rolledBack = historyBefore(
    [
      { id: 'first', role: 'assistant', text: '', a2ui: changed },
      {
        id: 'action',
        role: 'user',
        text: 'Submit',
        modelText: `[UI_ACTION]\n${JSON.stringify({ action: { surfaceId: 'example-form' }, surface: original })}`,
      },
    ],
    1,
  );
  assert.deepEqual(rolledBack[0].a2ui, combined);
});

test('action request rejects missing/mismatched payload and validates full target snapshot', () => {
  const request = {
    messages: [{ role: 'user', content: 'Submit' }],
    surfaceId: 'example-form',
    surface: original,
  };
  assert.equal(chatRequestSchema.safeParse(request).success, false);
  assert.equal(
    chatRequestSchema.safeParse({ ...request, action: { name: 'submit', surfaceId: 'other' } })
      .success,
    false,
  );
  assert.equal(
    chatRequestSchema.safeParse({
      ...request,
      action: { name: 'submit', surfaceId: 'example-form' },
    }).success,
    true,
  );
  assert.equal(validateSurfaceSnapshot(original, 'example-form'), undefined);
  assert.ok(validateSurfaceSnapshot([...original, ...second], 'example-form'));
  assert.ok(validateSurfaceSnapshot(original.slice(1), 'example-form'));
  const prompt = buildA2uiActionPrompt(
    { name: 'submit', surfaceId: 'example-form', context: { topic: 'TLS' } },
    original,
  );
  assert.match(prompt, /TLS/);
  assert.match(prompt, /full state/);
});

test('snapshot permits old detached components and lifecycle does not retain deleted surfaces', () => {
  const detached = [
    ...original,
    {
      version: 'v0.9',
      updateComponents: {
        surfaceId: 'example-form',
        components: [{ id: 'root', component: 'Column', children: ['title'] }],
      },
    },
  ];
  assert.equal(validateSurfaceSnapshot(detached, 'example-form'), undefined);
  assert.ok(
    validateStructure(
      [{ version: 'v0.9', createSurface: { surfaceId: 'example-form', catalogId: 'x' } }],
      original,
    ),
  );
  assert.equal(
    validateStructure(
      [{ version: 'v0.9', deleteSurface: { surfaceId: 'example-form' } }],
      original,
    ),
    undefined,
  );
});
