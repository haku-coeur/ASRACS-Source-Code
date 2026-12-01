import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { MQ9_GEOMETRY } from '../js/mq9-geometry.js';
import { buildMQ9 } from '../js/mq9.js';

test('MQ-9 mesh is tied to final plan sources and full-size shaft axes', async () => {
  const { metadata, meshes, lines } = MQ9_GEOMETRY;
  assert.match(metadata.source, /final Version B plan\/source\/mq9\.py/);
  for (const [path, expected] of Object.entries(metadata.sourceSha256)) {
    const source = await readFile(new URL(`../../${path}`, import.meta.url));
    assert.equal(createHash('sha256').update(source).digest('hex'), expected, path);
  }
  assert.equal(metadata.axes, 'Three [plan Y, plan Z, -plan X]');
  assert.ok(Math.abs(metadata.spanMetres - 20.016) < 1e-9);
  assert.ok(Math.abs(metadata.shaftStationMetresFromNose - 5.52) < 1e-9);
  assert.deepEqual(metadata.propellerPivot.map(value => Number(value.toFixed(2))), [0, 0.21, 4.98]);
  assert.ok(meshes.length > 2);
  assert.equal(lines.length, 3);
});

test('exported MQ-9 mesh has finite nondegenerate triangles and symmetric span', () => {
  const { meshes, metadata } = MQ9_GEOMETRY;
  let triangles = 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity;
  for (const mesh of meshes) {
    assert.equal(mesh.positions.length % 9, 0);
    assert.ok(['airframe','propeller'].includes(mesh.part));
    assert.ok(/^#[0-9a-f]{6}$/i.test(mesh.color));
    const p = mesh.positions;
    triangles += p.length / 9;
    for (let i = 0; i < p.length; i += 9) {
      const a = p.slice(i, i+3), b = p.slice(i+3, i+6), c = p.slice(i+6, i+9);
      assert.ok([...a,...b,...c].every(Number.isFinite));
      const u = b.map((v,j) => v-a[j]), v = c.map((x,j) => x-a[j]);
      const area2 = Math.hypot(u[1]*v[2]-u[2]*v[1],
        u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]);
      assert.ok(area2 > 1e-9, `degenerate triangle in ${mesh.part}`);
      for (const point of [a,b,c]) {
        minX = Math.min(minX, point[0]); maxX = Math.max(maxX, point[0]);
        minZ = Math.min(minZ, point[2]);
      }
    }
  }
  assert.equal(triangles, metadata.triangles);
  assert.ok(Math.abs((maxX-minX)-metadata.spanMetres) < 1e-6);
  assert.ok(Math.abs(maxX+minX) < 1e-6);
  assert.ok(Math.abs(minZ+metadata.shaftStationMetresFromNose) < 1e-6);
});

test('MQ-9 renderer builds separate airframe and animated pusher propeller', () => {
  const model = buildMQ9();
  assert.equal(model.group.name, 'ASRACS MQ-9 plan model');
  assert.equal(model.group.children.length, 2);
  const propeller = model.group.children.find(child => child.name === 'Pusher propeller');
  assert.ok(propeller);
  assert.ok(propeller.children.length > 0);
  const before = propeller.rotation.z;
  model.tick(0.05, 720);
  assert.notEqual(propeller.rotation.z, before);
  model.dispose();
  model.dispose();
});
