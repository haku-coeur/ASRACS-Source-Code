// Exact procedural scenery functions from ASCS/dashboard/js/livery.js
// Source SHA-256: 0f1bf67fb32d54d5e78efa77d29511773912706d6d6d186996b6b8bf6ebcf84b
import * as THREE from 'three';

// Patchwork farmland seen from altitude, for the ground far below.
export function groundTexture(renderer) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  g.fillStyle = '#5f7a4e';
  g.fillRect(0, 0, size, size);
  const colors = ['#6f8a55', '#87995c', '#a3a46a', '#58744a', '#7b8f61', '#958c62', '#4f6b45', '#8fa36b'];
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = colors[Math.floor(rand() * colors.length)];
    g.globalAlpha = 0.55 + rand() * 0.45;
    const w = 40 + rand() * 140;
    const h = 40 + rand() * 140;
    g.save();
    g.translate(rand() * size, rand() * size);
    g.rotate((rand() - 0.5) * 0.5);
    g.fillRect(-w / 2, -h / 2, w, h);
    g.restore();
  }
  g.globalAlpha = 0.5;
  g.strokeStyle = '#3f5636';
  g.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.moveTo(rand() * size, 0);
    g.bezierCurveTo(rand() * size, size * 0.3, rand() * size, size * 0.7, rand() * size, size);
    g.stroke();
  }
  g.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 4;
  return texture;
}

// A soft cumulus puff for the cloud layer.
export function cloudTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 26; i++) {
    const x = size * (0.25 + rand() * 0.5);
    const y = size * (0.38 + rand() * 0.3);
    const r = size * (0.12 + rand() * 0.16);
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
