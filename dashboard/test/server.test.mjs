import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createDashboardServer, resolveRequest, contentSecurityPolicy } from '../serve.mjs';

test('Content-Security-Policy is same-origin and allows only hashed inline scripts', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const map = html.replace(/\r\n?/g, '\n').match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
  const hash = createHash('sha256').update(map, 'utf8').digest('base64');
  const policy = contentSecurityPolicy(html);
  assert.match(policy, /default-src 'self'/);
  assert.ok(policy.includes(`script-src 'self' 'sha256-${hash}'`));
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|\*/);
  assert.match(policy, /object-src 'none'.*frame-ancestors 'none'/);
  // CRLF and LF copies of a page hash identically; external scripts are not hashed.
  assert.equal(contentSecurityPolicy(html.replace(/\r?\n/g, '\r\n')), policy);
  assert.equal(contentSecurityPolicy(html.replace(/\r?\n/g, '\n')), policy);
  assert.equal(contentSecurityPolicy('<script src="/a.js"></script>'), contentSecurityPolicy(''));
  const server = createDashboardServer();
  const headers = await new Promise(resolve => {
    const response = { writeHead(status, values) { this.values = values; return this; },
      end() { resolve(this.values); } };
    server.emit('request', { method: 'GET', url: '/' }, response);
  });
  assert.equal(headers['Content-Security-Policy'], policy);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
});

test('static route whitelist rejects malformed and escaped paths', () => {
  assert.equal(resolveRequest('/%GG').status,400);
  assert.equal(resolveRequest('/dashboard/%00bad.js').status,400);
  assert.equal(resolveRequest('/dashboard/%5Cbad.js').status,400);
  assert.equal(resolveRequest('/docs/PROTOCOL.md').status,404);
  assert.equal(resolveRequest('/dashboard/../docs/PROTOCOL.md').status,404);
  assert.equal(resolveRequest('/dashboard/index.html').status,200);
  assert.equal(resolveRequest('/dashboard/').file,resolveRequest('/').file);
  assert.equal(resolveRequest('/simulation/device.js').status,200);
});

test('server serves dashboard and simulation modules', async () => {
  const server = createDashboardServer();
  const request = url => new Promise(resolve => {
    const response={status:0,body:'',writeHead(status){this.status=status;return this},end(data){this.body=data?.toString()??'';resolve(this)}};
    server.emit('request',{method:'GET',url},response);
  });
  const home=await request('/');
  assert.equal(home.status,200);
  assert.match(home.body,/ASRACS · Flight Monitor/);
  assert.match(home.body,/href="\/dashboard\/css\/app.css"/);
  assert.match(home.body,/src="\/dashboard\/js\/app.js"/);
  assert.equal((await request('/dashboard/css/app.css')).status,200);
  assert.equal((await request('/dashboard/js/app.js')).status,200);
  assert.equal((await request('/dashboard/communication/protocol.js')).status,200);
  assert.equal((await request('/dashboard/fonts/Barlow-Regular.ttf')).status,200);
  const module=await request('/simulation/device.js');
  assert.equal(module.status,200);
  assert.match(module.body,/class SimulationDevice/);
  assert.equal((await request('/docs/PROTOCOL.md')).status,404);
});
