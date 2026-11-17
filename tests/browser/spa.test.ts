import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { readBrowserUrl } from '../../server/local-tools/browser';
import { readLocalUrl } from '../../server/local-tools/read-url';
import { parseAllowlist } from '../../server/local-tools/policy';
import { PermissionBroker } from '../../server/local-tools/permissions';

async function start(server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}
const executablePath = process.env.BROWSER_EXECUTABLE_PATH;

test('renders a hash SPA with compressed scripts and async GET data through pinned Node requests', async (t) => {
  const hits: string[] = [];
  const nonce = crypto.randomUUID();
  const server = createServer((req, res) => {
    hits.push(req.url!);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.authorization, undefined);
    if (req.url === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript', 'Content-Encoding': 'gzip' });
      res.end(
        gzipSync(
          `setTimeout(async () => { const data = await fetch('/api').then(r => r.json()); document.body.innerText = 'Rendered ' + data.value + ' route=' + location.hash; }, 600);`,
        ),
      );
    } else if (req.url === '/api') {
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ value: nonce }));
    } else
      res
        .writeHead(200, { 'Content-Type': 'text/html' })
        .end('<div id="root">Loading</div><script src="/app.js"></script>');
  });
  const origin = await start(server);
  t.after(() => server.close());
  const http = await readLocalUrl(origin, {
    appPort: 4317,
    grants: parseAllowlist(JSON.stringify([origin])),
    signal: new AbortController().signal,
  });
  assert.doesNotMatch(http.text, new RegExp(nonce));
  assert.ok(http.warnings?.some((w) => w.includes('SPA')));
  const broker = new PermissionBroker();
  const approvals: string[] = [];
  const result = await readBrowserUrl(origin + '/#/dashboard', {
    appPort: 4317,
    executablePath,
    signal: new AbortController().signal,
    authorize: broker.forBrowserRequest((event) => {
      if (event.type === 'permission') {
        approvals.push(event.request.url!);
        assert.equal(event.request.mode, 'browser');
        broker.settle(event.request.id, true);
      }
    }),
  });
  assert.match(result.text, new RegExp(nonce));
  assert.match(result.text, /route=#\/dashboard/);
  assert.equal(result.url, origin + '/#/dashboard');
  assert.deepEqual(approvals, [origin]);
  assert.ok(hits.includes('/api'));
  assert.ok(hits.every((path) => !path.includes('#')));
});

test('cross-origin redirects and fetches require approval; denied targets and POST never receive traffic', async (t) => {
  const targetHits: string[] = [];
  const other = createServer((req, res) => {
    targetHits.push(req.url!);
    res
      .writeHead(200, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' })
      .end('Approved cross origin');
  });
  const otherOrigin = await start(other);
  t.after(() => other.close());
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url!);
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: otherOrigin + '/target' }).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<p>Read only shell</p><script>
      fetch('${otherOrigin}/data').catch(() => {});
      fetch('/write', {method:'POST', body:'not allowed'}).catch(() => {});
      const ws = new WebSocket('${otherOrigin.replace('http:', 'ws:')}/socket'); ws.onerror = () => {};
    </script>`);
  });
  const origin = await start(server);
  t.after(() => server.close());
  const broker = new PermissionBroker();
  const approvals: string[] = [];
  const authorize = broker.forBrowserRequest((event) => {
    if (event.type === 'permission') {
      approvals.push(event.request.url!);
      broker.settle(event.request.id, event.request.url === origin);
    }
  });
  const result = await readBrowserUrl(origin, {
    appPort: 4317,
    executablePath,
    signal: new AbortController().signal,
    authorize,
  });
  assert.equal(targetHits.length, 0);
  assert.ok(!hits.includes('/write'));
  assert.ok(result.warnings.some((w) => w.includes('拒绝')));
  assert.ok(result.warnings.some((w) => w.includes('POST')));
  assert.deepEqual(approvals, [origin, otherOrigin]);
  await assert.rejects(
    readBrowserUrl(origin + '/redirect', {
      appPort: 4317,
      executablePath,
      signal: new AbortController().signal,
      authorize,
    }),
    /拒绝/,
  );
  assert.equal(targetHits.length, 0);
  const permitted = new PermissionBroker();
  const redirected = await readBrowserUrl(origin + '/redirect', {
    appPort: 4317,
    executablePath,
    signal: new AbortController().signal,
    authorize: permitted.forBrowserRequest((event) => {
      if (event.type === 'permission') permitted.settle(event.request.id, true);
    }),
  });
  assert.match(redirected.text, /Approved cross origin/);
  assert.ok(targetHits.includes('/target'));
});

test('browser blocks DNS rebinding after consent and closes cancelled page loads', async (t) => {
  const hits: string[] = [];
  let slowStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    slowStarted = resolve;
  });
  const server = createServer((req, res) => {
    hits.push(req.url!);
    if (req.url === '/slow') {
      slowStarted();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>should not read</p>');
  });
  const origin = await start(server);
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  let resolves = 0;
  await assert.rejects(
    readBrowserUrl(origin.replace('127.0.0.1', 'rebinding.test'), {
      appPort: 4317,
      executablePath,
      signal: new AbortController().signal,
      authorize: async () => undefined,
      resolve: async () => [
        { address: ++resolves === 1 ? '127.0.0.1' : '169.254.169.254', family: 4 },
      ],
    }),
    /元数据|链路本地/,
  );
  assert.equal(hits.length, 0);
  const controller = new AbortController();
  const read = readBrowserUrl(origin + '/slow', {
    appPort: 4317,
    executablePath,
    signal: controller.signal,
    authorize: async () => undefined,
  });
  const rejected = assert.rejects(read);
  await started;
  controller.abort();
  await rejected;
  assert.deepEqual(hits, ['/slow']);
});
