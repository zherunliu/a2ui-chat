import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSystemPrompt, SHADCN_PROMPT_CATALOG, withPruning } from '../src/lib/a2ui/prompt';
import { actionSystemPrompt, systemPrompt } from '../server/prompt';
import { actionUpdateExample, formExample, listExample, tableExample } from '../src/lib/examples';
import { validateBlock } from '../src/lib/a2ui/validate';

test('list templates, tables and minimal action examples validate against the rendering catalog', () => {
  for (const messages of [listExample(), tableExample()])
    assert.equal(validateBlock(JSON.stringify(messages)).error, undefined);
  assert.equal(
    validateBlock(JSON.stringify(actionUpdateExample()), 'example-form', formExample()).error,
    undefined,
  );
});

test('action prompt exposes only update messages and all ordinary few-shot examples validate', () => {
  const schema = actionSystemPrompt
    .split('---BEGIN A2UI JSON SCHEMA---')[1]
    .split('---END A2UI JSON SCHEMA---')[0];
  assert.doesNotMatch(schema, /CreateSurfaceMessage|DeleteSurfaceMessage/);
  assert.match(schema, /UpdateComponentsMessage/);
  const blocks = [...systemPrompt.matchAll(/<a2ui-json>(\[[\s\S]*?)<\/a2ui-json>/g)];
  assert.equal(blocks.length, 5);
  assert.match(systemPrompt, /lookup_weather/);
  for (const block of blocks) assert.equal(validateBlock(block[1]).error, undefined);
});

test('ported prompt generators and schema pruning are usable without mutating the shared catalog', () => {
  const original = JSON.stringify(SHADCN_PROMPT_CATALOG);
  const pruned = withPruning(
    SHADCN_PROMPT_CATALOG,
    ['Text', 'Column'],
    ['UpdateComponentsMessage'],
  );
  assert.deepEqual(Object.keys(pruned.catalogSchema.components!), ['Text', 'Column']);
  for (const format of ['direct-json', 'elemental', 'atom', 'express'] as const) {
    const prompt = generateSystemPrompt(format, {
      roleDescription: 'Assistant',
      allowedComponents: ['Text', 'Column'],
    });
    assert.match(prompt, /Text/);
    assert.ok(prompt.length > 100);
  }
  assert.equal(JSON.stringify(SHADCN_PROMPT_CATALOG), original);
});

test('prompt keeps A2UI presentation separate from tool permissions', () => {
  assert.match(systemPrompt, /Tools are read-only/);
  assert.doesNotMatch(systemPrompt, /见形|读写文件|通过工具写入项目文件/);
  assert.match(actionSystemPrompt, /ONLY one A2UI block/);
});
