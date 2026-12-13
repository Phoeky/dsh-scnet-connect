#!/usr/bin/env node
import assert from 'node:assert/strict';
import http from 'node:http';
import { createSettingsRoute, sendJson } from '../lib/scnet-http.js';

let calls = 0;
const owner = { principal: { kind: 'owner' } };
const routes = new Map();
function add(path, connection, peer, options) {
  const route = createSettingsRoute(connection, path, async (req, res) => {
    calls++;
    sendJson(res, 200, { ok: true }, { head: req.method === 'HEAD' });
  }, options);
  assert.equal(route.auth, 'required');
  routes.set(path, { route, peer });
}
const modern = { admit() { throw new Error('WebServer must own admission'); } };
add('/modern', modern, owner, { methods: ['GET', 'HEAD'] });
add('/missing-peer', modern);
add('/non-owner', modern, { principal: { kind: 'guest' } });
add('/unknown-principal', modern, {});
add('/legacy', { requestRejection: () => undefined });
add('/legacy-denied', { requestRejection: () => 401 });
add('/unavailable', {});
add('/mixed', { ...modern, requestRejection() { throw new Error('obsolete API called'); } }, owner);
const server = http.createServer((req, res) => {
  const { route, peer } = routes.get(req.url);
  route.handler(req, res, peer).catch((error) => res.destroy(error));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
try {
  for (const [path, method, status, invoked] of [
    ['/modern', 'GET', 200, true],
    ['/modern', 'HEAD', 200, true],
    ['/modern', 'POST', 405, false],
    ['/missing-peer', 'POST', 503, false],
    ['/non-owner', 'POST', 403, false],
    ['/unknown-principal', 'POST', 403, false],
    ['/legacy', 'POST', 200, true],
    ['/legacy-denied', 'POST', 401, false],
    ['/unavailable', 'POST', 503, false],
    ['/mixed', 'POST', 200, true],
  ]) {
    const before = calls;
    const response = await fetch(`${origin}${path}`, { method });
    assert.equal(response.status, status, `${method} ${path}`);
    assert.equal(calls - before, invoked ? 1 : 0, `handler admission: ${path}`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (method === 'HEAD') assert.equal(await response.text(), '');
    else await response.json();
    console.log(`  ✓ ${method} ${path}: ${status}`);
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
}
console.log('路由认证回归：全部通过');
