// Adapted from ASCS/dashboard/js/livery.js groundTexture/cloudTexture.
// Only procedural scenery textures transfer; no A350 livery or performance data.
import * as THREE from 'three';

export function groundTexture(renderer) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  g.fillStyle = '#809177';
  g.fillRect(0, 0, size, size);
  const colors = ['#879781', '#929e82', '#a3a88c', '#7e9078', '#8b9b83', '#a5a08a', '#788a73', '#95a18b'];
  let seed = 7;
  const rand = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = colors[Math.floor(rand() * colors.length)];
    g.globalAlpha = 0.35 + rand() * 0.25;
    const width = 40 + rand() * 140, height = 40 + rand() * 140;
    g.save();
    g.translate(rand() * size, rand() * size);
    g.rotate((rand() - 0.5) * 0.5);
    g.fillRect(-width / 2, -height / 2, width, height);
    g.restore();
  }
  g.globalAlpha = 0.25;
  g.strokeStyle = '#657965';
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
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

export function cloudTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  let seed = 11;
  const rand = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
  for (let i = 0; i < 26; i++) {
    const x = size * (0.25 + rand() * 0.5);
    const y = size * (0.38 + rand() * 0.3);
    const radius = size * (0.12 + rand() * 0.16);
    const gradient = g.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,0.55)');
    gradient.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
