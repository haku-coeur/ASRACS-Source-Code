import * as THREE from '../vendor/three/three.module.js';
import { MQ9_GEOMETRY } from './mq9-geometry.js';

/**
 * Three.js rendering of the final ASRACS Version B plan's MQ-9 mesh.
 * Coordinates are full-size metres, centered on the proposed pitch shaft.
 * Nose points toward -Z; right wing points toward +X; +Y is up.
 * This is visual geometry only. It does not represent an actuator command.
 */
export function buildMQ9() {
  const group = new THREE.Group();
  group.name = 'ASRACS MQ-9 plan model';
  const airframe = new THREE.Group();
  const propeller = new THREE.Group();
  airframe.name = 'Airframe';
  propeller.name = 'Pusher propeller';
  propeller.position.fromArray(MQ9_GEOMETRY.metadata.propellerPivot);
  group.add(airframe, propeller);

  const geometries = [];
  const materials = [];
  for (const meshData of MQ9_GEOMETRY.meshes) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(meshData.positions, 3));
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      color: meshData.color,
      roughness: meshData.color === '#141a20' ? 0.28 : 0.74,
      metalness: meshData.color === '#141a20' ? 0.18 : 0.08,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${meshData.part} ${meshData.color}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    (meshData.part === 'propeller' ? propeller : airframe).add(mesh);
    geometries.push(geometry);
    materials.push(material);
  }

  for (const lineData of MQ9_GEOMETRY.lines) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(lineData.positions, 3));
    const material = new THREE.LineBasicMaterial({ color: lineData.color });
    const line = new THREE.LineSegments(geometry, material);
    line.name = 'Plan detail line';
    airframe.add(line);
    geometries.push(geometry);
    materials.push(material);
  }

  let disposed = false;
  return {
    group,
    metadata: MQ9_GEOMETRY.metadata,
    tick(dt, rpm = 720) {
      if (!disposed && Number.isFinite(dt) && dt > 0) {
        const angularSpeed = (Number.isFinite(rpm) ? rpm : 0) * Math.PI * 2 / 60;
        propeller.rotation.z = (propeller.rotation.z + angularSpeed * Math.min(dt, 0.1)) % (Math.PI * 2);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      group.removeFromParent();
    },
  };
}

export const MQ9_METADATA = MQ9_GEOMETRY.metadata;
