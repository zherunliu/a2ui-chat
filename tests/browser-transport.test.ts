import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { fetchBrowserResource, MAX_RESOURCE_BYTES } from '../server/local-tools/browser-transport';

test('browser transport pins DNS, strips credentials/cookies, decompresses and bounds decoded bytes', async (t) => {
  const server = createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.referer, undefined);
    res.writeHead(200, {
      'Content-Type': 'text/plain',
      'Content-Encoding': 'gzip',
      'Set-Cookie': 'session=secret',
    });
    res.end(
      gzipSync(req.url === '/bomb' ? 'a'.repeat(MAX_RESOURCE_BYTES + 1) : 'rendered resource'),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = new URL(`http://fixture.invalid:${address.port}/resource`);
  const addresses = [{ address: '127.0.0.1', family: 4 }];
  const resource = await fetchBrowserResource(
    url,
    addresses,
    'GET',
    { cookie: 'private', authorization: 'private', referer: 'http://internal/private' },
    AbortSignal.timeout(5000),
  );
  assert.equal(resource.body.toString(), 'rendered resource');
  assert.equal(resource.headers['set-cookie'], undefined);
  assert.equal(resource.headers['content-encoding'], undefined);
  await assert.rejects(
    fetchBrowserResource(new URL('/bomb', url), addresses, 'GET', {}, AbortSignal.timeout(5000)),
    /5 MiB/,
  );
});
