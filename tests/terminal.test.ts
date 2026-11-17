import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { runTerminal } from '../server/local-tools/terminal';
import { PermissionBroker } from '../server/local-tools/permissions';
import { validateBlock } from '../src/lib/a2ui/validate';

const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

test('terminal grants are per-command and cannot be replayed or used as browser grants', async () => {
  const broker = new PermissionBroker();
  let prompts = 0;
  const authorize = broker.forTerminalRequest((event) => {
    if (event.type !== 'permission') return;
    prompts++;
    assert.equal(event.request.mode, 'terminal');
    assert.equal(event.request.command, 'pwd');
    assert.equal(event.request.cwd, '/project');
    assert.ok(validateBlock(JSON.stringify(event.request.messages)).messages);
    broker.settle(event.request.id, prompts === 1);
    assert.equal(broker.settle(event.request.id, true), false);
  });
  await authorize({ command: 'pwd', cwd: '/project' }, new AbortController().signal);
  await assert.rejects(
    authorize({ command: 'pwd', cwd: '/project' }, new AbortController().signal),
    /拒绝/,
  );
  assert.equal(prompts, 2);
});

test(
  'macOS terminal sandbox enforces files, clean environment, network, timeout and consent',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'a2ui-terminal-test-'));
    const root = path.join(folder, 'project');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(root);
    const outside = path.join(folder, 'outside.txt');
    await writeFile(outside, 'PRIVATE_FIXTURE');
    await writeFile(path.join(root, '.env'), 'PRIVATE_ENV_FIXTURE');
    t.after(() => rm(folder, { recursive: true, force: true }));
    const options = {
      root,
      signal: new AbortController().signal,
      authorize: async () => undefined,
    };
    const success = await runTerminal(
      "printf approved > result.txt; node -e 'console.log(2+3)'",
      '.',
      options,
    );
    assert.equal(success.exitCode, 0, success.text);
    assert.match(success.text, /5/);
    assert.equal(await readFile(path.join(root, 'result.txt'), 'utf8'), 'approved');
    for (const file of [outside, path.join(root, '.env')]) {
      const denied = await runTerminal(`cat ${quote(file)}`, '.', options);
      assert.notEqual(denied.exitCode, 0);
      assert.doesNotMatch(denied.text, /PRIVATE_FIXTURE|PRIVATE_ENV_FIXTURE/);
    }
    const clean = await runTerminal(
      "node -e 'console.log(Boolean(process.env.DEEPSEEK_API_KEY), Boolean(process.env.SSH_AUTH_SOCK))'",
      '.',
      options,
    );
    assert.match(clean.text, /false false/);
    let hits = 0;
    const server = createServer((_req, res) => {
      hits++;
      res.end('NETWORK_FIXTURE');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const network = await runTerminal(
      `curl --max-time 2 http://127.0.0.1:${address.port}`,
      '.',
      options,
    );
    assert.notEqual(network.exitCode, 0);
    assert.equal(hits, 0);
    const allowedNetwork = await runTerminal(
      `curl --max-time 2 http://127.0.0.1:${address.port}`,
      '.',
      {
        ...options,
        network: true,
        authorize: async (command) => {
          assert.equal(command.network, true);
        },
      },
    );
    assert.equal(allowedNetwork.exitCode, 0, allowedNetwork.text);
    assert.match(allowedNetwork.text, /NETWORK_FIXTURE/);
    assert.equal(hits, 1);
    await assert.rejects(runTerminal('pwd', '..', options), /当前项目/);
    await assert.rejects(
      runTerminal('touch forbidden.txt', '.', {
        ...options,
        authorize: async () => {
          throw new Error('denied');
        },
      }),
      /denied/,
    );
    await assert.rejects(readFile(path.join(root, 'forbidden.txt')));
    const timeout = await runTerminal('while true; do :; done', '.', {
      ...options,
      timeoutMs: 100,
    });
    assert.match(timeout.text, /超时/);
    const large = await runTerminal(
      'node -e \'process.stdout.write("x".repeat(100000)); require("fs").writeFileSync("after-output.txt", "complete")\'',
      '.',
      options,
    );
    assert.equal(large.truncated, true);
    assert.equal(large.exitCode, 0);
    assert.equal(await readFile(path.join(root, 'after-output.txt'), 'utf8'), 'complete');
    assert.ok(large.text.length <= 24000);
  },
);
