const completion = (value: unknown) => value;
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  authorizeUrl,
  parseAllowlist,
  resolveTarget,
  validateAddress,
} from '../server/local-tools/policy';
import { MAX_TEXT, readLocalUrl } from '../server/local-tools/read-url';
import { collectLocalReads, withLocalContext } from '../server/local-tools/agent';
import { toModelMessages } from '../src/lib/chat';
import { chatRequestSchema, type ChatEvent } from '../shared/chat-api';

const signal = () => new AbortController().signal;
const config = {
  apiKey: 'test-only-key',
  model: 'deepseek-flash',
  port: 4317,
  production: false,
  webSupported: true,
  localReadGrants: parseAllowlist('["http://localhost:8080/docs/*"]'),
};

test('allowlist matches scheme, host, port, path boundaries and exact query; rejects ambiguous URLs', () => {
  const grants = parseAllowlist(
    '["http://localhost:8080/docs/*","https://intranet.test/api/status?detail=1"]',
  );
  assert.equal(authorizeUrl('http://localhost:8080/docs/page', grants).hostname, 'localhost');
  assert.equal(
    authorizeUrl('https://intranet.test/api/status?detail=1', grants).search,
    '?detail=1',
  );
  for (const url of [
    'http://localhost:8081/docs/a',
    'https://localhost:8080/docs/a',
    'http://localhost.evil:8080/docs/a',
    'http://127.0.0.1:8080/docs/a',
    'http://localhost:8080/docsevil',
    'http://localhost:8080/docs/../admin',
    'http://localhost:8080/docs/%252e/admin',
    'http://localhost:8080/docs/a%2fb',
    'http://localhost:8080/docs/a;admin',
    'http://localhost:8080/docs/a?token=secret',
    'http://u:p@localhost:8080/docs/a',
    'file:///etc/passwd',
  ])
    assert.throws(() => authorizeUrl(url, grants), url);
  assert.throws(() => parseAllowlist('["http://*.test/*"]'));
  assert.throws(() => parseAllowlist('{}'));
  assert.throws(() => authorizeUrl('http://localhost:8080/docs/a', []));
});

test('private/loopback IPs require grants but metadata, special ranges and self access stay blocked', async () => {
  for (const ip of ['127.0.0.1', '::1', '10.0.0.4', '192.168.1.10', '172.16.0.2', 'fd00::1'])
    validateAddress(ip, 8080, 4317);
  for (const ip of [
    '169.254.169.254',
    'fd00:ec2::254',
    '168.63.129.16',
    '::ffff:169.254.169.254',
    'fe80::1',
    '0.0.0.0',
    '::',
    '224.0.0.1',
    'ff02::1',
  ])
    assert.throws(() => validateAddress(ip, 80, 4317), ip);
  assert.throws(() => validateAddress('::ffff:127.0.0.1', 4317, 4317));
  await assert.rejects(
    resolveTarget(new URL('http://internal.test:4317'), 4317, signal(), async () => [
      { address: '127.0.0.1', family: 4 },
    ]),
  );
  await assert.rejects(
    resolveTarget(new URL('http://internal.test'), 4317, signal(), async () => [
      { address: '10.0.0.4', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ]),
  );
});

test('reader pins DNS, sends GET without credentials, checks every redirect and caps content', async (t) => {
  let forbiddenHits = 0;
  const server = createServer((req, res) => {
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/good' });
      res.end();
    } else if (req.url === '/escape') {
      res.writeHead(302, { Location: '/forbidden' });
      res.end();
    } else if (req.url === '/forbidden') {
      forbiddenHits++;
      res.end();
    } else if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      res.end();
    } else if (req.url === '/big') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('a'.repeat(1024 * 1024 + 1));
    } else if (req.url === '/html') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<h1>A &amp; B</h1><script>secretScript()</script><p>Read me</p>');
    } else if (req.url === '/long') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('a'.repeat(MAX_TEXT + 5));
    } else if (req.url === '/binary') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end('binary');
    } else if (req.url === '/login') {
      res.writeHead(401);
      res.end();
    } else if (req.url === '/slow') {
      /* Await the client's timeout/cancellation. */
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          method: req.method,
          host: req.headers.host,
          cookie: req.headers.cookie ?? null,
          authorization: req.headers.authorization ?? null,
          nonce: 'local-fixture',
        }),
      );
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://internal.test:${address.port}`;
  let resolutions = 0;
  const options = {
    appPort: 4317,
    signal: signal(),
    grants: parseAllowlist(
      JSON.stringify(
        [
          '/good',
          '/redirect',
          '/escape',
          '/loop',
          '/big',
          '/html',
          '/long',
          '/binary',
          '/login',
          '/slow',
        ].map((path) => origin + path),
      ),
    ),
    resolve: async () => {
      resolutions++;
      return [{ address: '127.0.0.1', family: 4 }];
    },
  };
  const page = await readLocalUrl(origin + '/good', options);
  assert.deepEqual(JSON.parse(page.text), {
    method: 'GET',
    host: `internal.test:${address.port}`,
    cookie: null,
    authorization: null,
    nonce: 'local-fixture',
  });
  assert.equal(resolutions, 1); // No second DNS lookup when connecting.
  assert.equal((await readLocalUrl(origin + '/redirect', options)).url, origin + '/good');
  await assert.rejects(readLocalUrl(origin + '/escape', options), /未获授权/);
  assert.equal(forbiddenHits, 0);
  await assert.rejects(readLocalUrl(origin + '/loop', options), /重定向/);
  await assert.rejects(readLocalUrl(origin + '/big', options), /1 MiB/);
  await assert.rejects(readLocalUrl(origin + '/binary', options), /仅支持/);
  await assert.rejects(readLocalUrl(origin + '/login', options), /401/);
  const html = await readLocalUrl(origin + '/html', options);
  assert.match(html.text, /A & B/);
  assert.doesNotMatch(html.text, /secretScript/);
  const long = await readLocalUrl(origin + '/long', options);
  assert.equal(long.text.length, MAX_TEXT);
  assert.equal(long.truncated, true);
  await assert.rejects(readLocalUrl(origin + '/slow', { ...options, timeoutMs: 20 }), /超时/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readLocalUrl(origin + '/good', { ...options, signal: controller.signal }));
});

test('local tool execution requires consent, caps attempts and retains results for follow-up', async () => {
  const request = chatRequestSchema.parse({
    messages: [{ role: 'user', content: 'Read http://localhost:8080/docs/a' }],
  });
  const events: ChatEvent[] = [];
  let calls = 0;
  let reads = 0;
  const dependencies = {
    complete: async (body: Record<string, unknown>) => {
      calls++;
      assert.deepEqual(
        (body.tools as { type: string }[]).map((tool) => tool.type),
        ['function', 'function', 'function'],
      );
      return completion({
        choices: [
          {
            message: {
              content: null,
              tool_calls: Array.from({ length: 6 }, (_, index) => ({
                id: `call-${index}`,
                type: 'function',
                function: {
                  name: 'read_local_url',
                  arguments: JSON.stringify({ url: 'http://localhost:8080/docs/a' }),
                },
              })),
            },
          },
        ],
      });
    },
    read: async () => {
      reads++;
      return {
        url: 'http://localhost:8080/docs/a',
        text: 'Actual local content',
        truncated: false,
        status: 200,
      };
    },
  };
  const results = await collectLocalReads(
    { ...config, agentLimits: { rounds: 3, calls: 4, timeoutMs: 60000 } },
    request,
    signal(),
    (event) => events.push(event),
    dependencies,
  );
  assert.equal(reads, 4);
  assert.equal(calls, 1);
  assert.equal(results.length, 4);
  assert.ok(events.some((event) => event.type === 'notice'));
  assert.match(
    toModelMessages([{ id: 'a', role: 'assistant', text: 'Summary', localReads: results }])[0]
      .content,
    /Actual local content/,
  );
});

test('public-search request preserves the task and separates already handled local URLs', () => {
  const messages = [
    {
      role: 'user' as const,
      content: 'Read http://localhost:8080/docs/a and search official Node.js HTTP docs.',
    },
  ];
  const prepared = withLocalContext(messages, [
    {
      id: 'read',
      status: 'success',
      url: 'http://localhost:8080/docs/a',
      text: 'pending=7',
      truncated: false,
    },
  ]);
  assert.equal(prepared.length, 3);
  assert.match(prepared.at(-1)!.content, /search official Node.js HTTP docs/);
  assert.deepEqual(prepared.at(-1), messages[0]);
  assert.equal(prepared.at(-1)!.role, 'user');
  assert.match(prepared[1].content, /pending=7/);
  assert.equal(
    messages[0].content,
    'Read http://localhost:8080/docs/a and search official Node.js HTTP docs.',
  );
});

test('combined public retrieval excludes local history and keeps signed search sources', async () => {
  const { collectPublicContext } = await import('../server/local-tools/public-context');
  const events: ChatEvent[] = [];
  const steps = [
    {
      index: 0,
      calls: [
        {
          index: 0,
          id: 'search',
          type: 'deepseek_web_search',
          action: { type: 'search', queries: ['Node.js release'] },
          status: 'completed',
          sources: [{ url: 'https://nodejs.org/', title: 'Node.js' }],
          signature: 'keep-original-signature',
        },
      ],
    },
  ];
  const result = await collectPublicContext(
    config,
    chatRequestSchema.parse({
      messages: [
        { role: 'user', content: 'Earlier request' },
        { role: 'assistant', content: 'PRIVATE_RESPONSE_BODY' },
        {
          role: 'user',
          content:
            'Read http://localhost:8080/docs/a and http://new-intranet.test/status and search Node.js releases.',
        },
      ],
    }),
    signal(),
    (event) => events.push(event),
    ['http://new-intranet.test/status'],
    async (body) => {
      const serialized = JSON.stringify(body);
      assert.doesNotMatch(serialized, /PRIVATE_RESPONSE_BODY|localhost:8080|new-intranet/);
      assert.match(serialized, /search Node.js releases/);
      assert.deepEqual(body.tools, [{ type: 'deepseek_web_search' }]);
      return completion({
        choices: [{ message: { content: 'Public facts', server_tool_calls: steps } }],
      });
    },
  );
  assert.deepEqual(result.server_tool_calls, steps);
  assert.ok(
    events.some((event) => event.type === 'web' && event.sources[0]?.url === 'https://nodejs.org/'),
  );
});
