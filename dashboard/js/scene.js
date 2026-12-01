// Direct adaptation of ASCS/dashboard/js/scene.js.
// ASCS source SHA-256: d70df83ff9cae94c38591583de4e79600c126fe9f67f354aa4b3d7852d55c070
// ASCS sky, farmland, clouds, wind streaks, theme and camera behavior are retained.
// The A350 is replaced by the final ASRACS plan's MQ-9 mesh. Scenery and speed
// are educational virtual quantities; attitude is valid calibrated IMU data only.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { buildMQ9 } from './mq9.js';
import { groundTexture, cloudTexture } from './scene-textures.js';
import { Spring } from './spring.js';

const rad = THREE.MathUtils.degToRad;
const FT = 0.3048;
const KT = 0.514444;
const CLOUD_BASE_FT = 3500; // a cumulus layer at a fixed altitude, so climbs and descents show
const GROUND_SIZE = 60000;
const GROUND_TILES = 60;

// Keep the ASCS viewing angles. Scale distance by the profile length for Side,
// wingspan for Front and Chase, and the projected diagonal for three-quarter.
function view(label, position, scale, target = [0, 0, 0]) {
  return { label, position: position.map(value => value * scale), target: target.map(value => value * scale) };
}

export const VIEWS = {
  side: view('Side', [-152, 12, -8], 10.47 / 73.79),
  quarter: view('¾', [-108, 30, -110], 0.26),
  front: view('Front', [-16, 9, -150], 20.016 / 64.75),
  chase: view('Chase', [0, 22, 150], 20.016 / 64.75, [0, 1, 0]),
};

const TIMES = {
  day: {
    elevation: 38, azimuth: 215, turbidity: 4.5, rayleigh: 1.0, mie: 0.004, mieG: 0.78, exposure: 0.6,
    sun: 0xffffff, sunIntensity: 2.6, hemi: 0.35, fog: 0xbcd0e4, fogDensity: 0.00012, cloud: 0xffffff, streak: 0xffffff,
  },
  dusk: {
    elevation: 4, azimuth: 238, turbidity: 8, rayleigh: 2.4, mie: 0.006, mieG: 0.86, exposure: 0.48,
    sun: 0xffb27a, sunIntensity: 2.0, hemi: 0.22, fog: 0x8d8796, fogDensity: 0.00014, cloud: 0xffd2b8, streak: 0xffd8c0,
  },
};

export function createScene(canvas, { reducedMotion: initialReducedMotion = false, onViewChange } = {}) {
  let reducedMotion = initialReducedMotion;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60000);
  camera.position.set(...VIEWS.side.position);

  // Drag to orbit; the view keeps a little momentum after you let go.
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = !reducedMotion;
  controls.dampingFactor = 0.075;
  controls.minDistance = 12;
  controls.maxDistance = 120;
  controls.target.set(0, 0, 0);

  // Sky, sun and the environment the paint reflects.
  const sky = new Sky();
  sky.scale.setScalar(40000);
  scene.add(sky);
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  scene.add(sun);
  const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x6b7a66, 0.35);
  scene.add(hemi);
  scene.fog = new THREE.FogExp2(0xbcd0e4, 0.00008);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envTarget = null;

  // The copied ASCS farmland scrolls at the educational virtual speed.
  const groundMap = groundTexture(renderer);
  groundMap.repeat.set(GROUND_TILES, GROUND_TILES);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE),
    new THREE.MeshStandardMaterial({ map: groundMap, roughness: 1, metalness: 0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);

  // A cumulus layer at a fixed altitude.
  const cloudMap = cloudTexture();
  const clouds = Array.from({ length: 70 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: cloudMap, transparent: true, depthWrite: false, opacity: 0.92 }));
    const size = 380 + Math.random() * 620;
    sprite.scale.set(size, size * 0.55, 1);
    sprite.userData = { x: (Math.random() - 0.5) * 12000, z: (Math.random() - 0.5) * 12000, dy: Math.random() * 160 };
    scene.add(sprite);
    return sprite;
  });

  const aircraft = buildMQ9();
  const plane = aircraft.group;
  plane.rotation.order = 'YXZ'; // yaw, then pitch, then roll: the aircraft order
  scene.add(plane);
  const originalMaterials = new Map();
  plane.traverse(child => {
    if (!child.isMesh) return;
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
      if (!originalMaterials.has(material)) originalMaterials.set(material, {
        opacity: material.opacity, transparent: material.transparent, depthWrite: material.depthWrite,
      });
    }
  });
  let ghosted = false;
  function setGhosted(value) {
    if (value === ghosted) return;
    ghosted = value;
    for (const [material, initial] of originalMaterials) {
      material.opacity = value ? 0.3 : initial.opacity;
      material.transparent = value || initial.transparent;
      material.depthWrite = value ? false : initial.depthWrite;
      material.needsUpdate = true;
    }
  }

  // Decorative ASCS wind streaks. These do not measure airflow or represent
  // the virtual flight-path angle used by ASRACS's derived AoA calculation.
  const STREAKS = 48;
  const streakPos = new Float32Array(STREAKS * 6);
  const streaks = Array.from({ length: STREAKS }, () => ({
    x: (Math.random() - 0.5) * 130,
    y: (Math.random() - 0.5) * 60,
    z: (Math.random() - 0.5) * 260,
    len: 6 + Math.random() * 10,
  }));
  const streakGeo = new THREE.BufferGeometry();
  streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
  const streakMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false, fog: false });
  const streakLines = new THREE.LineSegments(streakGeo, streakMat);
  streakLines.frustumCulled = false;
  streakLines.visible = !reducedMotion;
  scene.add(streakLines);

  let airspeedKt = 80; // educational virtual speed
  let altitudeFt = 1000; // educational virtual altitude
  let throttle = 0;
  let attitudeValid = false;
  let pitchDeg = 0;
  let rollDeg = 0;
  let currentTimeOfDay = 'day';

  function setTimeOfDay(name) {
    const t = TIMES[name];
    if (!t) return;
    currentTimeOfDay = name;
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, rad(90 - t.elevation), rad(t.azimuth));
    const u = sky.material.uniforms;
    u.turbidity.value = t.turbidity;
    u.rayleigh.value = t.rayleigh;
    u.mieCoefficient.value = t.mie;
    u.mieDirectionalG.value = t.mieG;
    u.sunPosition.value.copy(sunDir);
    renderer.toneMappingExposure = t.exposure;
    sun.color.set(t.sun);
    sun.intensity = t.sunIntensity;
    sun.position.copy(sunDir).multiplyScalar(500);
    hemi.intensity = t.hemi;
    scene.fog.color.set(t.fog);
    scene.fog.density = t.fogDensity;
    for (const c of clouds) c.material.color.set(t.cloud);
    streakMat.color.set(t.streak);

    // Reflections: render this sky into an environment map for the paint and metal.
    const envScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(10);
    envSky.material.uniforms.turbidity.value = t.turbidity;
    envSky.material.uniforms.rayleigh.value = t.rayleigh;
    envSky.material.uniforms.mieCoefficient.value = t.mie;
    envSky.material.uniforms.mieDirectionalG.value = t.mieG;
    envSky.material.uniforms.sunPosition.value.copy(sunDir);
    envScene.add(envSky);
    envTarget?.dispose();
    envTarget = pmrem.fromScene(envScene);
    scene.environment = envTarget.texture;
    envSky.geometry.dispose();
    envSky.material.dispose();
  }

  // Camera presets, animated with springs from wherever the camera is now.
  const springs = Array.from({ length: 6 }, () => new Spring(0, { response: 0.7, damping: 1 }));
  let animatingView = false;
  let currentView = 'side';
  let insets = { left: 0, right: 0, top: 0, bottom: 0 };
  function fitPosition(view) {
    // Fit the plan mesh in the unobstructed space between the ASCS panels.
    const target = new THREE.Vector3(...view.target);
    const direction = new THREE.Vector3(...view.position).sub(target);
    let distance = direction.length();
    direction.normalize();
    const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
    const up = new THREE.Vector3().crossVectors(direction, right).normalize();
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const freeWidth = Math.max(100, width - insets.left - insets.right);
    const freeHeight = Math.max(100, height - insets.top - insets.bottom);
    const tangent = Math.tan(rad(camera.fov / 2));
    const horizontal = tangent * (width / height) * (freeWidth / width) * 0.9;
    const vertical = tangent * (freeHeight / height) * 0.9;
    const point = new THREE.Vector3();
    plane.updateWorldMatrix(true, true);
    plane.traverse(child => {
      const positions = child.geometry?.getAttribute('position');
      if (!positions) return;
      for (let index = 0; index < positions.count; index++) {
        point.fromBufferAttribute(positions, index).applyMatrix4(child.matrixWorld).sub(target);
        const depth = point.dot(direction);
        distance = Math.max(distance,
          depth + Math.abs(point.dot(right)) / horizontal,
          depth + Math.abs(point.dot(up)) / vertical);
      }
    });
    controls.maxDistance = Math.max(120, distance * 1.5);
    return direction.multiplyScalar(distance).add(target).toArray();
  }
  function setView(name, { immediate = false } = {}) {
    const v = VIEWS[name];
    if (!v) return;
    currentView = name;
    const from = [...camera.position.toArray(), ...controls.target.toArray()];
    const position = fitPosition(v);
    const to = [...position, ...v.target];
    if (immediate || reducedMotion) {
      camera.position.set(...position);
      controls.target.set(...v.target);
      animatingView = false;
    } else {
      springs.forEach((s, i) => s.jump(from[i]).to(to[i]));
      animatingView = true;
    }
    onViewChange?.(name);
  }
  const onDoubleClick = () => setView(currentView === 'free' ? 'side' : currentView);
  canvas.addEventListener('dblclick', onDoubleClick);
  const onOrbitStart = () => {
    animatingView = false;
    if (currentView !== 'free') {
      currentView = 'free';
      onViewChange?.('free');
    }
  };
  controls.addEventListener('start', onOrbitStart);

  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Centre the aircraft in the space the floating panels leave free.
    camera.setViewOffset(w, h, (insets.right - insets.left) / 2, (insets.bottom - insets.top) / 2, w, h);
    camera.updateProjectionMatrix();
    if (currentView === 'free') return;
    if (animatingView) {
      const view = VIEWS[currentView];
      const to = [...fitPosition(view), ...view.target];
      springs.forEach((spring, index) => spring.to(to[index]));
    } else setView(currentView, { immediate: true });
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  let contextLost = false;
  const onContextLost = event => { event.preventDefault(); contextLost = true; };
  const onContextRestored = () => { contextLost = false; resize(); setTimeOfDay(currentTimeOfDay); };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  setTimeOfDay('day');
  setView('side', { immediate: true });

  return {
    setView,
    setTimeOfDay,
    setReducedMotion(value) {
      reducedMotion = !!value;
      controls.enableDamping = !reducedMotion;
      streakLines.visible = !reducedMotion;
      if (reducedMotion && animatingView) setView(currentView, { immediate: true });
    },
    setInsets(next) {
      if (Object.keys(insets).every(edge => insets[edge] === next[edge])) return;
      insets = next;
      resize();
    },
    setFlight({ speedKt, altFt }) {
      if (Number.isFinite(speedKt)) airspeedKt = speedKt;
      if (Number.isFinite(altFt)) altitudeFt = altFt;
    },
    setTelemetry(data, valid) {
      attitudeValid = !!valid && Number.isFinite(data?.pitch) && Number.isFinite(data?.roll);
      if (attitudeValid) {
        pitchDeg = data.pitch;
        rollDeg = data.roll;
      }
      if (data) {
        if (Number.isFinite(data.speed)) airspeedKt = data.speed;
        if (Number.isFinite(data.altitude)) altitudeFt = data.altitude;
        if (Number.isFinite(data.throttle)) throttle = data.throttle;
      }
      setGhosted(!attitudeValid);
    },
    render(dt) {
      if (contextLost) return;
      if (attitudeValid) plane.rotation.set(rad(pitchDeg), 0, rad(-rollDeg));
      else plane.rotation.set(0, 0, 0);
      aircraft.tick(reducedMotion ? 0 : dt, attitudeValid ? throttle * 1200 : 0);

      const travel = attitudeValid && !reducedMotion ? airspeedKt * KT * dt : 0; // virtual metres
      const altM = Math.max(altitudeFt * FT, 6);
      ground.position.y = -altM;
      groundMap.offset.y += travel / (GROUND_SIZE / GROUND_TILES);
      const layer = (CLOUD_BASE_FT - altitudeFt) * FT;
      for (const c of clouds) {
        const d = c.userData;
        d.z += reducedMotion ? 0 : travel;
        if (d.z > 6000) d.z -= 12000;
        c.position.set(d.x, layer + d.dy, d.z);
      }

      if (streakLines.visible) {
        const step = travel * 0.35;
        streaks.forEach((s, i) => {
          s.z += step;
          if (s.z > 130) {
            s.z -= 260;
            s.x = (Math.random() - 0.5) * 130;
            s.y = (Math.random() - 0.5) * 60;
          }
          streakPos.set([s.x, s.y, s.z - s.len, s.x, s.y, s.z], i * 6);
        });
        streakGeo.attributes.position.needsUpdate = true;
      }

      if (animatingView) {
        springs.forEach((s) => s.step(dt));
        camera.position.set(springs[0].value, springs[1].value, springs[2].value);
        controls.target.set(springs[3].value, springs[4].value, springs[5].value);
        if (springs.every((s) => s.settled)) animatingView = false;
      }
      controls.update();
      renderer.render(scene, camera);
    },
    dispose() {
      observer.disconnect();
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      controls.removeEventListener('start', onOrbitStart);
      controls.dispose();
      aircraft.dispose();
      ground.geometry.dispose();
      ground.material.dispose();
      groundMap.dispose();
      cloudMap.dispose();
      for (const cloud of clouds) cloud.material.dispose();
      streakGeo.dispose();
      streakMat.dispose();
      sky.geometry.dispose();
      sky.material.dispose();
      envTarget?.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
