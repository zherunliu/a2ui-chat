import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import catalog from '../src/lib/a2ui/catalog.json';
import common from '../src/lib/a2ui/common_types.json';
import protocol from '../src/lib/a2ui/server_to_client.json';

const reference = '.ref/yukino-dev-agent/lib/a2ui/prompt/schemas/';
test(
  'all 65 component schemas and common/protocol schemas match the reference checkout',
  {
    skip: !existsSync(reference) && 'Local reference checkout is not available',
  },
  async () => {
    const [original, originalCommon, originalProtocol] = await Promise.all(
      ['catalog', 'common_types', 'server_to_client'].map(async (name) =>
        JSON.parse(await readFile(`${reference}${name}.json`, 'utf8')),
      ),
    );
    assert.equal(Object.keys(catalog.components).length, 65);
    assert.deepEqual(catalog.components, original.components);
    assert.deepEqual(catalog.$defs, original.$defs);
    assert.deepEqual(common, originalCommon);
    assert.deepEqual(protocol, originalProtocol);
  },
);
