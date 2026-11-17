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

const signal = () => new AbortController().signal;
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
