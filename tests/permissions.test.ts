import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { PermissionBroker } from '../server/local-tools/permissions';
import { readLocalUrl } from '../server/local-tools/read-url';
import { parseAllowlist } from '../server/local-tools/policy';
import { permissionRequest, type PermissionRequest } from '../shared/permission';
import { validateBlock } from '../src/lib/a2ui/validate';

const signal = () => new AbortController().signal;

test('permission surfaces are valid A2UI and approvals are single-use, scoped and cancellable', async () => {
  const broker = new PermissionBroker(25);
  const requests: PermissionRequest[] = [];
  const authorize = broker.forRequest([], (event) => {
    if (event.type === 'permission') requests.push(event.request);
  });
  const url = new URL('http://localhost:3000/status');
  const first = authorize(url, signal());
  const request = requests[0];
  assert.ok(validateBlock(JSON.stringify(request.messages)).messages);
  assert.equal(broker.settle('invented-id', true), false);
  assert.equal(broker.settle(request.id, true), true);
  await first;
  assert.equal(broker.settle(request.id, true), false);
  await authorize(url, signal());
  assert.equal(requests.length, 1);
  const denied = authorize(new URL('/other', url), signal());
  broker.settle(requests[1].id, false);
  await assert.rejects(denied, /拒绝/);
  await assert.rejects(authorize(new URL('/other', url), signal()), /拒绝/);
  assert.equal(requests.length, 2);
  const controller = new AbortController();
  const cancelled = authorize(new URL('/cancel', url), controller.signal);
  controller.abort();
  await assert.rejects(cancelled);
  assert.equal(broker.settle(requests[2].id, true), false);
  const expired = authorize(new URL('/expire', url), signal());
  await assert.rejects(expired, /超时/);
  assert.equal(broker.settle(requests[3].id, true), false);
  await broker.forRequest(parseAllowlist('["http://localhost:3000/status"]'), () =>
    assert.fail('pre-approved'),
  )(url, signal());
  const fresh = broker.forRequest([], (event) => {
    if (event.type === 'permission') broker.settle(event.request.id, false);
  });
  await assert.rejects(fresh(url, signal()), /拒绝/);
  assert.ok(permissionRequest(crypto.randomUUID(), url.href).surfaceId.startsWith('permission-'));
});

test('no HTTP request occurs before approval; redirects ask again; blocked IPs never prompt', async (t) => {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url!);
    if (req.url === '/start') res.writeHead(302, { Location: '/target' }).end();
    else res.writeHead(200, { 'Content-Type': 'text/plain' }).end('actual response');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  const broker = new PermissionBroker();
  let firstRequest: PermissionRequest | undefined;
  let ready!: () => void;
  const requested = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const authorize = broker.forRequest([], (event) => {
    if (event.type !== 'permission') return;
    if (event.request.url?.endsWith('/start')) {
      firstRequest = event.request;
      ready();
    } else broker.settle(event.request.id, false);
  });
  const read = readLocalUrl(origin + '/start', {
    grants: [],
    appPort: 4317,
    signal: signal(),
    authorize,
  });
  await requested;
  assert.deepEqual(hits, []);
  broker.settle(firstRequest!.id, true);
  await assert.rejects(read, /拒绝/);
  assert.deepEqual(hits, ['/start']);
  await assert.rejects(
    readLocalUrl('http://169.254.169.254/latest', {
      grants: [],
      appPort: 4317,
      signal: signal(),
      authorize: async () => assert.fail('blocked targets cannot request approval'),
    }),
  );
  const approved = broker.forRequest([], (event) => {
    if (event.type === 'permission') broker.settle(event.request.id, true);
  });
  const page = await readLocalUrl(origin + '/target', {
    grants: [],
    appPort: 4317,
    signal: signal(),
    authorize: approved,
  });
  assert.equal(page.text, 'actual response');
});

test('browser permissions are origin-scoped, separate from HTTP grants and serialized across resources', async () => {
  const broker = new PermissionBroker();
  const requests: PermissionRequest[] = [];
  const authorize = broker.forBrowserRequest((event) => {
    if (event.type === 'permission') requests.push(event.request);
  });
  const first = authorize(new URL('http://localhost:3000/app'), signal());
  const duplicate = authorize(new URL('http://localhost:3000/script.js'), signal());
  const other = authorize(new URL('http://localhost:4000/data'), signal());
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].mode, 'browser');
  assert.equal(requests[0].url, 'http://localhost:3000');
  assert.ok(validateBlock(JSON.stringify(requests[0].messages)).messages);
  broker.settle(requests[0].id, true);
  await Promise.all([first, duplicate]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 2);
  broker.settle(requests[1].id, false);
  await assert.rejects(other, /拒绝/);
  await assert.rejects(authorize(new URL('http://localhost:4000/another'), signal()), /拒绝/);
  assert.equal(requests.length, 2);
});
