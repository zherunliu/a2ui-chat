import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { collectLocalReads, localContext } from '../server/local-tools/agent';
import { runTerminal } from '../server/local-tools/terminal';
import { PermissionBroker } from '../server/local-tools/permissions';
import { chatRequestSchema, type ChatEvent } from '../shared/chat-api';
import { messageSchema, toModelMessages } from '../src/lib/chat';

const config = {
  apiKey: 'test',
  model: 'deepseek-flash',
  port: 4317,
  production: false,
  webSupported: false,
  localReadGrants: [],
};

test('task grant covers subsequent workspace commands, separates network and expires on cancellation/request end', async () => {
  const broker = new PermissionBroker();
  let prompts = 0;
  const send = (event: ChatEvent) => {
    if (event.type !== 'permission') return;
    prompts++;
    assert.equal(event.request.network, prompts === 2);
    broker.settle(event.request.id, true, 'task');
  };
  const controller = new AbortController();
  const authorize = broker.forTerminalRequest(send);
  await authorize({ command: 'pwd', cwd: '/project' }, controller.signal);
  await authorize({ command: 'node test.js', cwd: '/project/src' }, controller.signal);
  assert.equal(prompts, 1);
  await authorize(
    { command: 'curl https://example.com', cwd: '/project', network: true },
    controller.signal,
  );
  await authorize(
    { command: 'curl https://example.com/docs', cwd: '/project', network: true },
    controller.signal,
  );
  assert.equal(prompts, 2);
  controller.abort();
  await assert.rejects(authorize({ command: 'pwd', cwd: '/project' }, controller.signal));
  await broker.forTerminalRequest(send)(
    { command: 'pwd', cwd: '/project' },
    new AbortController().signal,
  );
  assert.equal(prompts, 3);
});

test('expanded execution budget continues beyond four calls and fails honestly at a configured limit', async () => {
  let rounds = 0;
  let calls = 0;
  const events: ChatEvent[] = [];
  const results = await collectLocalReads(
    { ...config, agentLimits: { rounds: 10, calls: 7, timeoutMs: 60000 } },
    { messages: [{ role: 'user', content: '分析并验证多个步骤' }] },
    new AbortController().signal,
    (event) => events.push(event),
    {
      complete: async () => ({
        choices: [
          {
            message: {
              content: `步骤 ${++rounds}`,
              tool_calls: [
                {
                  id: `call-${rounds}`,
                  type: 'function',
                  function: { name: 'run_terminal', arguments: JSON.stringify({ command: 'pwd' }) },
                },
              ],
            },
          },
        ],
      }),
      authorizeTerminal: async () => undefined,
      terminal: async () => ({
        text: String(++calls),
        cwd: '/project',
        exitCode: 0,
        truncated: false,
      }),
    },
  );
  assert.equal(rounds, 7);
  assert.equal(calls, 7);
  assert.equal(results.length, 7);
  assert.ok(events.some((event) => event.type === 'progress' && event.message === '步骤 6'));
  assert.ok(events.some((event) => event.type === 'notice' && event.message.includes('预算')));
});

test(
  'agent writes files, observes a failing test, fixes and verifies across multiple real commands with one task grant',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'a2ui-agent-task-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const commands = [
      `printf 'module.exports = (a,b) => a-b;' > sum.cjs`,
      `node -e 'require("assert").equal(require("./sum.cjs")(2,3),5)'`,
      `printf 'module.exports = (a,b) => a+b;' > sum.cjs`,
      `node -e 'require("assert").equal(require("./sum.cjs")(2,3),5); console.log("PASS")'`,
      `node -e 'require("fs").writeFileSync("result.json",JSON.stringify({sum:require("./sum.cjs")(2,3)}))'`,
      `cat result.json`,
    ];
    let round = 0;
    let prompts = 0;
    const broker = new PermissionBroker();
    const authorizeTerminal = broker.forTerminalRequest((event) => {
      if (event.type === 'permission') {
        prompts++;
        broker.settle(event.request.id, true, 'task');
      }
    });
    const results = await collectLocalReads(
      config,
      { messages: [{ role: 'user', content: '实现加法，运行测试并把结果写入 JSON' }] },
      new AbortController().signal,
      () => undefined,
      {
        complete: async (body) => {
          const messages = body.messages as { role: string; content: string }[];
          if (round === 2) {
            const failure = JSON.parse(messages.at(-1)!.content);
            assert.equal(failure.status, 'error');
            assert.match(failure.text, /AssertionError/);
          }
          if (round === commands.length)
            return {
              choices: [{ message: { content: '文件已修复，测试通过，结果已写入 result.json。' } }],
            };
          const command = commands[round++];
          return {
            choices: [
              {
                message: {
                  content: `正在执行第 ${round} 步`,
                  tool_calls: [
                    {
                      id: `step-${round}`,
                      type: 'function',
                      function: {
                        name: 'run_terminal',
                        arguments: JSON.stringify({ command, timeout_seconds: 10 }),
                      },
                    },
                  ],
                },
              },
            ],
          };
        },
        authorizeTerminal,
        terminal: (command, cwd, options) => runTerminal(command, cwd, { ...options, root }),
      },
    );
    assert.equal(results.length, 6);
    assert.equal(prompts, 1);
    assert.equal(results[1].status, 'error');
    assert.match(results[3].text!, /PASS/);
    assert.deepEqual(JSON.parse(await readFile(path.join(root, 'result.json'), 'utf8')), {
      sum: 5,
    });
  },
);

test('large multi-step results remain persistable and request context is bounded without losing original output', () => {
  const results = Array.from({ length: 64 }, (_, index) => ({
    id: String(index),
    method: 'terminal' as const,
    status: 'success' as const,
    text: 'x'.repeat(23000),
  }));
  const message = messageSchema.parse({
    id: 'a',
    role: 'assistant',
    text: 'Done',
    localReads: results,
  });
  const content = toModelMessages([message])[0].content;
  assert.ok(content.length < 120000);
  assert.ok(localContext(results).length < 120000);
  assert.equal(results[0].text.length, 23000);
  assert.equal(
    chatRequestSchema.safeParse({
      messages: [
        { role: 'assistant', content },
        { role: 'user', content: '继续' },
      ],
    }).success,
    true,
  );
});
