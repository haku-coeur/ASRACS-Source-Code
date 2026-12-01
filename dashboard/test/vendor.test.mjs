import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createDashboardServer } from '../serve.mjs';

const vendor = new URL('../vendor/three/', import.meta.url);
const hashes = {
  'three.module.js': '76dea8151bc9352aef3528b4262e249b2604f62543828328db978d060d61a495',
  'addons/controls/OrbitControls.js': '5a44a9e86a2a0fb11933eed69bc2cd33c76a496854c1aed6ed776efa87d7b064',
  'addons/objects/Sky.js': 'eacd17d5debec3b909d1208304d70024a59c38c58b6533fcd4711f8a6a0b63bc',
  'LICENSE': '852e0e8699169bf9f6fdc6bda3e682d078dcbc738b5d33e74df594721bff271d',
};

test('pinned local Three.js modules match registry tarball files', async () => {
  for (const [path, expected] of Object.entries(hashes)) {
    const bytes = await readFile(new URL(path, vendor));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, path);
  }
  const orbit = await readFile(new URL('addons/controls/OrbitControls.js', vendor), 'utf8');
  const sky = await readFile(new URL('addons/objects/Sky.js', vendor), 'utf8');
  assert.match(orbit, /from 'three'/);
  assert.match(sky, /from 'three'/);
});

test('loopback server serves local Three.js modules as JavaScript', async () => {
  const server = createDashboardServer();
  const request = path => new Promise(resolve => {
    const response = { status: 0, headers: {}, bytes: null,
      writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this; },
      end(bytes) { this.bytes = bytes; resolve(this); } };
    server.emit('request', { method: 'GET', url: path }, response);
  });
  for (const path of ['three.module.js','addons/controls/OrbitControls.js','addons/objects/Sky.js']) {
    const result = await request(`/dashboard/vendor/three/${path}`);
    assert.equal(result.status, 200, path);
    assert.match(result.headers['Content-Type'], /^text\/javascript/);
    assert.ok(result.bytes.length > 1000);
  }
});

test('browser import map resolves scene dependencies locally', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const match = html.match(/<script type="importmap">([^<]+)<\/script>/);
  assert.ok(match, 'import map is required for Three.js addon bare imports');
  const map = JSON.parse(match[1]).imports;
  assert.equal(map.three, '/dashboard/vendor/three/three.module.js');
  assert.equal(map['three/addons/'], '/dashboard/vendor/three/addons/');
  const scene = await readFile(new URL('../js/scene.js', import.meta.url), 'utf8');
  assert.match(scene, /buildMQ9/);
  assert.match(scene, /from 'three\/addons\/controls\/OrbitControls\.js'/);
  assert.match(scene, /from 'three\/addons\/objects\/Sky\.js'/);
  assert.doesNotMatch(scene, /from ['"]https?:/);
});
