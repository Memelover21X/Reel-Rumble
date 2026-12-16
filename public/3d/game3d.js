// Reel Rumble 3D: a Three.js view of the same lake. Networking, input, HUD and prediction come from
// ../game.js (the 2D client); this file only draws the world in 3D and maps the mouse onto the water.
import * as THREE from './three.min.js';
import { client as C } from '../game.js?v=5';
import { WORLD, ZONES, HARBORS, ISLANDS, FISH, HOSTILE, CAST_RANGE, COLORS, zoneAt, inHarbor } from '../shared.js?v=5';

const TAU = Math.PI * 2;
// Colours are used exactly as written (no colour-space conversion), so they match the 2D game.
THREE.ColorManagement.enabled = false;

const canvas = document.getElementById('c3');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 10, 12000);
let zoom = 1;
addEventListener('wheel', (e) => { zoom = Math.max(0.55, Math.min(1.9, zoom * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: true });

// Same formula as the water shader, so boats and fish ride the waves.
const waveH = (x, z, t) => Math.sin(x * 0.012 + t * 1.3) * 4 + Math.sin(z * 0.017 + t * 1.7) * 3 + Math.sin((x + z) * 0.006 + t * 0.8) * 5;

// ---------- sky, fog, light ----------
const SKY = ['#a8dcf0', '#8cc8e8', '#93dff0', '#93a68e', '#cfdbe6', '#3f5c82', '#4b2b3c'];
const LIGHT = [1, 1, 1, 0.85, 1, 0.65, 0.55];
const skyColor = new THREE.Color(SKY[0]);
scene.background = skyColor;
scene.fog = new THREE.Fog(skyColor, 1100, 3000);
const hemi = new THREE.HemisphereLight('#ffffff', '#335566', 2.2);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff4e0', 2.0);
sun.position.set(-0.5, 1, 0.35);
scene.add(sun);

const mat = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
const glowMat = (color) => new THREE.MeshBasicMaterial({ color });

// ---------- water ----------
function zoneTexture() {
  const k = 0.1, c = document.createElement('canvas');
  c.width = WORLD.w * k; c.height = WORLD.h * k;
  const g = c.getContext('2d');
  for (const Z of ZONES) { g.fillStyle = Z.water; g.fillRect(Z.x0 * k, Z.y0 * k, (Z.x1 - Z.x0) * k, (Z.y1 - Z.y0) * k); }
  // soften the borders between zones
  const b = document.createElement('canvas'); b.width = c.width; b.height = c.height;
  const bg = b.getContext('2d');
  bg.filter = 'blur(14px)';
  bg.drawImage(c, 0, 0);
  bg.filter = 'none';
  const t = new THREE.CanvasTexture(b);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
const waterUniforms = {
  uTime: { value: 0 }, uZones: { value: zoneTexture() }, uFog: { value: new THREE.Color() },
  uFogNear: { value: 1100 }, uFogFar: { value: 3000 }, uCam: { value: new THREE.Vector3() }, uLight: { value: 1 },
};
const waterGeo = new THREE.PlaneGeometry(WORLD.w, WORLD.h, 256, 160);
waterGeo.rotateX(-Math.PI / 2);
waterGeo.translate(WORLD.w / 2, 0, WORLD.h / 2);
const water = new THREE.Mesh(waterGeo, new THREE.ShaderMaterial({
  uniforms: waterUniforms, transparent: true,
  vertexShader: `
    uniform float uTime;
    varying vec2 vUv; varying vec3 vPos; varying float vH;
    void main() {
      vUv = uv;
      vec3 p = position;
      float h = sin(p.x * 0.012 + uTime * 1.3) * 4.0 + sin(p.z * 0.017 + uTime * 1.7) * 3.0 + sin((p.x + p.z) * 0.006 + uTime * 0.8) * 5.0;
      p.y += h; vH = h; vPos = p;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }`,
  fragmentShader: `
    uniform sampler2D uZones; uniform float uTime; uniform vec3 uFog; uniform float uFogNear; uniform float uFogFar;
    uniform vec3 uCam; uniform float uLight;
    varying vec2 vUv; varying vec3 vPos; varying float vH;
    void main() {
      vec3 base = texture2D(uZones, vUv).rgb;
      float crest = smoothstep(8.5, 12.0, vH);
      float ripple = sin(vPos.x * 0.09 + uTime * 2.0) * sin(vPos.z * 0.08 - uTime * 1.6);
      vec3 col = base * (0.8 + vH * 0.012) * uLight + crest * 0.07 + smoothstep(0.85, 1.0, ripple) * 0.06;
      float f = smoothstep(uFogNear, uFogFar, distance(uCam, vPos));
      gl_FragColor = vec4(mix(col, uFog, f), mix(0.84, 1.0, f));
    }`,
}));
water.renderOrder = 1;
scene.add(water);

// ---------- shore (land around the lake) ----------
{
  const land = mat('#3d6b35'), sand = mat('#e9d8a6');
  const pad = 3000, h = 24;
  const box = (x, z, w, d, m, y = h / 2 - 8) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); scene.add(b); };
  box(WORLD.w / 2, -pad / 2 - 40, WORLD.w + pad * 2, pad, land);
  box(WORLD.w / 2, WORLD.h + pad / 2 + 40, WORLD.w + pad * 2, pad, land);
  box(-pad / 2 - 40, WORLD.h / 2, pad, WORLD.h + 80, land);
  box(WORLD.w + pad / 2 + 40, WORLD.h / 2, pad, WORLD.h + 80, land);
  // sand beach strip
  box(WORLD.w / 2, -20, WORLD.w + 80, 40, sand, h / 2 - 12);
  box(WORLD.w / 2, WORLD.h + 20, WORLD.w + 80, 40, sand, h / 2 - 12);
  box(-20, WORLD.h / 2, 40, WORLD.h, sand, h / 2 - 12);
  box(WORLD.w + 20, WORLD.h / 2, 40, WORLD.h, sand, h / 2 - 12);
}

// ---------- islands, themed by zone ----------
const lavaMats = [];
for (const I of ISLANDS) {
  const z = zoneAt(I.x, I.y);
  const g = new THREE.Group();
  g.position.set(I.x, 0, I.y);
  const theme = z === 4 ? ['#f1f3f5', '#dbe4ff', '#bac8ff'] : z === 6 ? ['#3b2f2f', '#2b2b30', '#e8590c']
    : z === 3 ? ['#7a6a4f', '#4b6b33', '#36522a'] : z === 2 ? ['#ffe8cc', '#69a85a', '#4c8a3f'] : ['#e9d8a6', '#5a9e4b', '#3f7d36'];
  const base = new THREE.Mesh(new THREE.CylinderGeometry(I.r, I.r * 1.12, 26, 40), mat(theme[0]));
  base.position.y = 0;
  g.add(base);
  const top = new THREE.Mesh(new THREE.SphereGeometry(I.r * 0.74, 32, 12, 0, TAU, 0, Math.PI / 2), mat(theme[1]));
  top.scale.y = z === 6 ? 0.9 : 0.32;
  top.position.y = 12;
  g.add(top);
  const rnd = (k) => Math.abs(Math.sin(I.x * 12.9898 + I.y * 78.233 + k * 37.7)) % 1;
  if (z === 6) {
    // volcano: rocky cone with a glowing crater
    g.remove(top);
    const coneH = I.r * 0.55;
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(I.r * 0.2, I.r * 0.8, coneH, 24), mat('#5a4848'));
    cone.position.y = 12 + coneH / 2;
    g.add(cone);
    const lava = new THREE.MeshBasicMaterial({ color: '#ff6b00' });
    lavaMats.push(lava);
    const crater = new THREE.Mesh(new THREE.CylinderGeometry(I.r * 0.16, I.r * 0.16, 2, 20), lava);
    crater.position.y = 12 + coneH + 0.5;
    g.add(crater);
  } else if (z === 4) {
    for (let t = 0; t < 4; t++) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(I.r * 0.12, I.r * (0.35 + rnd(t) * 0.3), 6), mat('#e7f5ff'));
      const a = t * 1.7 + I.x, d = I.r * 0.35;
      sp.position.set(Math.cos(a) * d, 18 + I.r * 0.12, Math.sin(a) * d);
      g.add(sp);
    }
  } else {
    for (let t = 0; t < 4; t++) {
      const a = t * 1.7 + I.x, d = I.r * 0.35, hgt = I.r * (0.28 + rnd(t) * 0.2);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 3.5, hgt * 0.5, 6), mat('#6d4c33'));
      trunk.position.set(Math.cos(a) * d, 14 + hgt * 0.25, Math.sin(a) * d);
      const crown = new THREE.Mesh(z === 3 || z === 2 ? new THREE.SphereGeometry(I.r * 0.15, 10, 8) : new THREE.ConeGeometry(I.r * 0.15, hgt, 8), mat(theme[2]));
      crown.position.set(trunk.position.x, 14 + hgt * 0.75, trunk.position.z);
      g.add(trunk, crown);
    }
  }
  scene.add(g);
}

// ---------- harbors & outposts ----------
const beacons = [];
for (const h of HARBORS) {
  const wood = mat('#8d6e4c'), post = mat('#6d4c33');
  if (h.main) {
    for (let i = 0; i < 3; i++) {
      const len = h.x + 20;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 5, 26), wood);
      deck.position.set(len / 2 - 40, 9, h.y - 57 + i * 55);
      scene.add(deck);
      for (let x = 0; x < h.x - 40; x += 34) {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 2.5, 26, 6), post);
        p.position.set(x, 2, h.y - 70 + i * 55); scene.add(p);
        const p2 = p.clone(); p2.position.z += 26; scene.add(p2);
      }
    }
    // harbour master's hut
    const hut = new THREE.Mesh(new THREE.BoxGeometry(60, 40, 60), mat('#c0846a'));
    hut.position.set(-10, 26, h.y - 140); scene.add(hut);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(50, 30, 4), mat('#8f3b2c'));
    roof.position.set(-10, 61, h.y - 140); roof.rotation.y = Math.PI / 4; scene.add(roof);
  } else {
    const a = new THREE.Mesh(new THREE.BoxGeometry(140, 5, 24), wood); a.position.set(h.x, 9, h.y); scene.add(a);
    const b = new THREE.Mesh(new THREE.BoxGeometry(24, 5, 140), wood); b.position.set(h.x, 9, h.y); scene.add(b);
    // lighthouse
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(10, 14, 60, 12), mat('#f1e3c8'));
    tower.position.set(h.x, 40, h.y); scene.add(tower);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(11.2, 12.6, 14, 12), mat('#e03131'));
    band.position.set(h.x, 40, h.y); scene.add(band);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(8, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffec99', transparent: true }));
    lamp.position.set(h.x, 76, h.y); scene.add(lamp);
    beacons.push(lamp);
  }
  // buoys around the safe area
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * TAU;
    const buoy = new THREE.Mesh(new THREE.SphereGeometry(5, 10, 8), mat(i % 2 ? '#ffffff' : '#e03131'));
    buoy.userData = { x: h.x + Math.cos(a) * h.r, z: h.y + Math.sin(a) * h.r };
    buoy.position.set(buoy.userData.x, 3, buoy.userData.z);
    scene.add(buoy);
    beacons.push(buoy);
  }
}

// ---------- decorations ----------
const vents = [];
for (const d of C.DECOR) {
  let m;
  if (d.kind === 'coral') {
    m = new THREE.Group();
    const c = mat(d.s < 0.5 ? '#ff8787' : '#ffc078');
    for (let k = 0; k < 4; k++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(d.r * 0.4, 8, 6), c);
      s.position.set(Math.cos(d.a + k * 1.6) * d.r * 0.6, -10, Math.sin(d.a + k * 1.6) * d.r * 0.6);
      m.add(s);
    }
  } else if (d.kind === 'lily') {
    m = new THREE.Mesh(new THREE.CylinderGeometry(d.r * 0.7, d.r * 0.7, 1.5, 16, 1, false, d.a, TAU - 0.6), mat('#69aa50'));
    m.userData.float = true;
    if (d.s > 0.75) { const f = new THREE.Mesh(new THREE.SphereGeometry(4, 8, 6), mat('#f783ac')); f.position.y = 3; m.add(f); }
  } else if (d.kind === 'ice') {
    m = new THREE.Mesh(new THREE.CylinderGeometry(d.r * 0.6, d.r * 0.66, 4, 6), mat('#f0f8ff'));
    m.rotation.y = d.a; m.userData.float = true;
  } else if (d.kind === 'vent') {
    const v = new THREE.MeshBasicMaterial({ color: '#ff6b00', transparent: true, opacity: 0.6 });
    m = new THREE.Mesh(new THREE.CylinderGeometry(d.r * 0.8, d.r * 0.8, 1, 16), v);
    m.position.y = -4; vents.push({ m: v, s: d.s });
  } else continue; // 'glow' only makes sense in 2D
  m.position.x = d.x; m.position.z = d.y;
  m.userData.d = d;
  scene.add(m);
  if (m.userData.float) beacons.push(m);
}

// ---------- models ----------
function fishBody(len, wid, ht, material) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), material);
  body.scale.set(len, ht, wid);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(ht * 0.9, len * 0.7, 4), material);
  tail.rotation.z = Math.PI / 2; // point backwards (-x)
  tail.scale.z = 0.25;
  tail.position.x = -len * 1.15;
  g.add(body, tail);
  return g;
}
function eyes(g, x, y, z, r, color = '#ffffff') {
  const m = glowMat(color);
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), m); e.position.set(x, y, z * s); g.add(e); }
}
// A chain of spheres that wiggles behind the head (eels, morays, wyrms, the Leviathan).
function segmented(s, n, c1, c2, spike, eye) {
  const g = new THREE.Group();
  const m1 = mat(c1), m2 = mat(c2), ms = spike && mat(spike);
  const segs = [];
  for (let i = 1; i <= n; i++) {
    const r = s * (0.6 - i * (0.36 / n));
    const seg = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), i % 2 ? m1 : m2);
    if (ms) { const sp = new THREE.Mesh(new THREE.ConeGeometry(r * 0.35, r * 0.9, 6), ms); sp.position.y = r * 1.1; seg.add(sp); }
    seg.userData = { i, off: -i * s * 0.55 };
    seg.position.x = seg.userData.off;
    g.add(seg); segs.push(seg);
  }
  const head = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), m2);
  head.scale.set(s * 0.75, s * 0.45, s * 0.55);
  g.add(head);
  eyes(g, s * 0.45, s * 0.25, s * 0.25, Math.max(2.5, s * 0.08), eye);
  g.userData.segs = segs;
  g.userData.segS = s;
  return g;
}
function buildHostile(H) {
  const s = H.size, c = mat(H.color);
  let g;
  switch (H.shape) {
    case 'leviathan': g = segmented(s, 6, '#4c2ea8', '#5f3dc4', '#9775fa', '#ff6b6b'); break;
    case 'wyrm': g = segmented(s, 6, '#c92a2a', '#e8590c', '#ffd43b', '#fff3bf'); break;
    case 'moray': g = segmented(s, 7, '#2b8a3e', '#2f9e44', '#8ce99a', '#ffd43b'); break;
    case 'eel': g = segmented(s, 5, H.color, H.name === 'Magma Eel' ? '#c92a2a' : '#495057', null, '#ffffff'); break;
    case 'shark': case 'orca': {
      g = fishBody(s * 1.4, s * 0.45, s * 0.5, c);
      const fin = new THREE.Mesh(new THREE.ConeGeometry(s * 0.3, s * (H.shape === 'orca' ? 1.1 : 0.8), 4), c);
      fin.scale.z = 0.25; fin.position.set(-s * 0.1, s * 0.75, 0); fin.rotation.z = 0.25;
      g.add(fin);
      if (H.shape === 'orca') {
        const patch = mat(H.color === '#212529' ? '#f8f9fa' : '#74c0fc');
        for (const z of [-1, 1]) { const p = new THREE.Mesh(new THREE.SphereGeometry(s * 0.2, 8, 6), patch); p.scale.set(1.3, 0.6, 0.5); p.position.set(s * 0.8, s * 0.15, z * s * 0.35); g.add(p); }
      }
      eyes(g, s * 1.15, s * 0.1, s * 0.25, 2.5);
      break;
    }
    case 'barracuda': g = fishBody(s * 1.6, s * 0.3, s * 0.35, c); eyes(g, s * 1.3, s * 0.1, s * 0.18, 2, '#ffe066'); break;
    case 'gator': {
      g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), c); body.scale.set(s, s * 0.32, s * 0.45); g.add(body);
      const snout = new THREE.Mesh(new THREE.BoxGeometry(s * 0.9, s * 0.18, s * 0.3), c); snout.position.set(s * 1.25, 0, 0); g.add(snout);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(s * 0.25, s * 1.3, 6), c); tail.rotation.z = Math.PI / 2; tail.position.x = -s * 1.4; g.add(tail);
      for (const [lx, lz] of [[0.5, -1], [0.5, 1], [-0.5, -1], [-0.5, 1]]) { const l = new THREE.Mesh(new THREE.SphereGeometry(s * 0.16, 8, 6), c); l.position.set(lx * s, -s * 0.1, lz * s * 0.5); g.add(l); }
      for (let i = 0; i < 6; i++) { const r = new THREE.Mesh(new THREE.ConeGeometry(s * 0.07, s * 0.16, 4), mat('#2b3a1f')); r.position.set(-s * 0.9 + i * s * 0.32, s * 0.33, 0); g.add(r); }
      eyes(g, s * 0.85, s * 0.2, s * 0.15, 2.5, '#ffe066');
      if (H.boss) {
        const gold = mat('#fcc419');
        for (let i = 0; i < 5; i++) { const k = new THREE.Mesh(new THREE.ConeGeometry(s * 0.06, s * 0.3, 4), gold); k.position.set(s * 0.45 + Math.cos(i / 5 * TAU) * s * 0.12, s * 0.45, Math.sin(i / 5 * TAU) * s * 0.12); g.add(k); }
      }
      break;
    }
    case 'seal': {
      g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), c); body.scale.set(s * 1.1, s * 0.45, s * 0.5); g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(s * 0.4, 12, 8), c); head.position.set(s * 1.0, s * 0.15, 0); g.add(head);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(s * 0.4, s * 0.6, 4), c); tail.rotation.z = -Math.PI / 2; tail.scale.z = 0.3; tail.position.x = -s * 1.25; g.add(tail);
      eyes(g, s * 1.3, s * 0.3, s * 0.15, 2.5, '#111111');
      break;
    }
    case 'squid': {
      g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), c); body.scale.set(s * 0.9, s * 0.4, s * 0.42); body.position.x = s * 0.3; g.add(body);
      const fin = new THREE.Mesh(new THREE.ConeGeometry(s * 0.4, s * 0.5, 4), c); fin.rotation.z = -Math.PI / 2; fin.scale.z = 0.25; fin.position.x = s * 1.2; g.add(fin);
      const arms = [];
      for (let i = 0; i < 6; i++) {
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 1, s * 1.6, 5), c);
        arm.geometry.translate(0, -s * 0.8, 0);
        arm.rotation.z = Math.PI / 2; arm.position.set(-s * 0.4, 0, (i - 2.5) * s * 0.12);
        arm.userData.i = i;
        g.add(arm); arms.push(arm);
      }
      g.userData.arms = arms;
      eyes(g, -s * 0.2, s * 0.25, s * 0.25, 4);
      break;
    }
    case 'angler': {
      g = fishBody(s, s * 0.7, s * 0.7, c);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, s * 1.1, 4), mat('#868e96'));
      rod.position.set(s * 0.7, s * 0.9, 0); rod.rotation.z = -0.8; g.add(rod);
      const lure = new THREE.Mesh(new THREE.SphereGeometry(4, 10, 8), glowMat('#c3fae8')); lure.position.set(s * 1.15, s * 1.25, 0); g.add(lure);
      eyes(g, s * 0.7, s * 0.3, s * 0.35, 2.5, '#ffe066');
      break;
    }
    case 'turtle': {
      g = new THREE.Group();
      const shell = new THREE.Mesh(new THREE.SphereGeometry(s * 0.8, 20, 10, 0, TAU, 0, Math.PI / 2), mat('#5c4b2a')); shell.scale.y = 0.55; g.add(shell);
      const skin = mat('#82a35c');
      const head = new THREE.Mesh(new THREE.SphereGeometry(s * 0.28, 12, 8), skin); head.position.set(s * 0.95, s * 0.05, 0); g.add(head);
      for (const [lx, lz] of [[0.45, -1], [0.45, 1], [-0.5, -1], [-0.5, 1]]) {
        const f = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), skin); f.scale.set(s * 0.3, s * 0.06, s * 0.14);
        f.position.set(lx * s, 0, lz * s * 0.75); f.rotation.y = lz * 0.6; g.add(f);
      }
      eyes(g, s * 1.15, s * 0.12, s * 0.12, 3, '#ff6b6b');
      break;
    }
    default: // piranha
      g = fishBody(s, s * 0.6, s * 0.55, c);
      eyes(g, s * 0.5, s * 0.25, s * 0.35, 2, '#ffe066');
  }
  if (H.boss) {
    // glowing ring on the water so bosses stand out
    const ring = new THREE.Mesh(new THREE.RingGeometry(s * 1.5, s * 1.7, 40), new THREE.MeshBasicMaterial({ color: H.mini ? '#ff922b' : '#9775fa', transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.material.depthTest = false;
    ring.renderOrder = 2;
    g.add(ring);
    g.userData.ring = ring;
  }
  return g;
}

function buildBoat(color) {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(24, 0);
  shape.quadraticCurveTo(10, -13, -16, -11);
  shape.lineTo(-18, 11);
  shape.quadraticCurveTo(10, 13, 24, 0);
  const hullGeo = new THREE.ExtrudeGeometry(shape, { depth: 10, bevelEnabled: true, bevelThickness: 2, bevelSize: 1.5, bevelSegments: 2 });
  hullGeo.rotateX(Math.PI / 2);
  hullGeo.translate(0, 8, 0);
  const hull = new THREE.Mesh(hullGeo, mat(color));
  g.add(hull);
  const deckShape = new THREE.Shape();
  deckShape.moveTo(16, 0); deckShape.quadraticCurveTo(6, -7, -11, -6); deckShape.lineTo(-12, 6); deckShape.quadraticCurveTo(6, 7, 16, 0);
  const deckGeo = new THREE.ShapeGeometry(deckShape);
  deckGeo.rotateX(Math.PI / 2);
  const deck = new THREE.Mesh(deckGeo, mat('#f1e3c8', { side: THREE.DoubleSide }));
  deck.position.y = 8.6;
  g.add(deck);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(10, 9, 10), mat('#ffffff'));
  cabin.position.set(-4, 13, 0);
  g.add(cabin);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(12, 2, 12), mat('#343a40'));
  roof.position.set(-4, 18.5, 0);
  g.add(roof);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.9, 26, 5), mat('#6d4c33'));
  rod.position.set(10, 18, 0); rod.rotation.z = -0.9;
  g.add(rod);
  return g;
}

// ---------- dynamic objects ----------
const boatObjs = new Map();   // player id -> {g, line, bob, color}
const fishObjs = new Map();   // fish id -> group
const darkFishMat = new THREE.MeshLambertMaterial({ color: '#082033', transparent: true, opacity: 0.7 });
const fishMats = new Map();
const fishMat = (sp) => {
  if (!fishMats.has(sp)) { const F = FISH[sp]; fishMats.set(sp, F.rare ? new THREE.MeshBasicMaterial({ color: F.color }) : mat(F.color)); }
  return fishMats.get(sp);
};

function lineFor() {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(13 * 3), 3));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85 }));
  line.frustumCulled = false;
  const bob = new THREE.Group();
  const top = new THREE.Mesh(new THREE.SphereGeometry(4, 10, 6, 0, TAU, 0, Math.PI / 2), mat('#e03131'));
  const bot = new THREE.Mesh(new THREE.SphereGeometry(4, 10, 6, 0, TAU, Math.PI / 2, Math.PI / 2), mat('#ffffff'));
  bob.add(top, bot);
  scene.add(line, bob);
  return { line, bob };
}

// particles (catches, hits, splashes) from the shared fx list
const MAXP = 1500;
const pGeo = new THREE.BufferGeometry();
pGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3));
pGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3));
const points = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 7, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false }));
points.frustumCulled = false;
points.renderOrder = 3;
scene.add(points);
const tmpColor = new THREE.Color();

// harpoons
const shotObjs = [];
const shotGeo = new THREE.CylinderGeometry(1.2, 1.2, 28, 5); shotGeo.rotateZ(Math.PI / 2);
const shotMat = mat('#dee2e6');

// slam warnings
const warnObjs = [];
const warnMat = () => new THREE.MeshBasicMaterial({ color: '#ff5a28', transparent: true, opacity: 0.3, depthWrite: false, depthTest: false, side: THREE.DoubleSide });

// cast range ring and aim marker (desktop)
const rangeRing = new THREE.Mesh(new THREE.RingGeometry(CAST_RANGE - 2, CAST_RANGE + 1, 80), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
rangeRing.rotation.x = -Math.PI / 2; rangeRing.renderOrder = 2;
const aim = new THREE.Mesh(new THREE.RingGeometry(6, 9, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
aim.rotation.x = -Math.PI / 2; aim.renderOrder = 4;
scene.add(rangeRing, aim);

// ---------- picking: mouse -> point on the water ----------
const ray = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hit = new THREE.Vector3();
C.hooks.pick = (mx, my) => {
  ray.setFromCamera(new THREE.Vector2((mx / C.W) * 2 - 1, -(my / C.H) * 2 + 1), camera);
  if (ray.ray.intersectPlane(plane, hit)) return { x: hit.x, y: hit.z };
  return { x: C.local.x, y: C.local.y };
};

// ---------- per frame ----------
const v3 = new THREE.Vector3();
function project(x, y, z) {
  v3.set(x, y, z).project(camera);
  if (v3.z > 1 || v3.z < -1) return null;
  return { x: (v3.x + 1) / 2 * C.W, y: (1 - v3.y) / 2 * C.H };
}
const lerpA = (a, b, k) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * k;

function sync(t) {
  // boats
  const seen = new Set();
  for (const p of C.players.values()) {
    seen.add(p.id);
    let o = boatObjs.get(p.id);
    const color = (C.names.get(p.id) || {}).color || '#cccccc';
    if (!o || o.color !== color) {
      if (o) scene.remove(o.g);
      o = { ...(o || lineFor()), g: buildBoat(color), color };
      scene.add(o.g);
      boatObjs.set(p.id, o);
    }
    o.g.visible = !p.dead;
    const wy = waveH(p.x, p.y, t);
    o.g.position.set(p.x, wy - 3, p.y);
    o.g.rotation.set(Math.sin(t * 2.1 + p.id) * 0.05, -p.a, Math.sin(t * 1.7 + p.id) * 0.04);
    const L = p.line, b = p.bob;
    o.line.visible = o.bob.visible = !!(L && b && !p.dead);
    if (o.line.visible) {
      const tipX = p.x + Math.cos(p.a) * 20, tipZ = p.y + Math.sin(p.a) * 20, tipY = wy + 28;
      const by = waveH(b.x, b.y, t) + (L.s === 2 ? Math.sin(t * 18) * 2 : L.s === 3 ? -3 : 0);
      o.bob.position.set(b.x, by, b.y);
      const taut = L.s === 4 ? L.tension / 100 : 0;
      const arr = o.line.geometry.attributes.position.array;
      for (let i = 0; i <= 12; i++) {
        const k = i / 12;
        arr[i * 3] = tipX + (b.x - tipX) * k;
        arr[i * 3 + 1] = tipY + (by - tipY) * k - Math.sin(k * Math.PI) * 22 * (1 - taut);
        arr[i * 3 + 2] = tipZ + (b.y - tipZ) * k;
      }
      o.line.geometry.attributes.position.needsUpdate = true;
      o.line.material.color.set(taut > 0.75 ? '#ff6b6b' : '#ffffff');
    }
  }
  for (const [id, o] of boatObjs) if (!seen.has(id)) { scene.remove(o.g, o.line, o.bob); boatObjs.delete(id); }

  // fish and hostiles
  const fseen = new Set();
  for (const f of C.fish.values()) {
    fseen.add(f.id);
    let g = fishObjs.get(f.id);
    if (!g) {
      if (f.k === 0) { const F = FISH[f.sp]; g = fishBody(F.size, F.size * 0.45, F.size * 0.4, darkFishMat); g.userData.passive = true; }
      else g = buildHostile(HOSTILE[f.sp]);
      scene.add(g);
      fishObjs.set(f.id, g);
    }
    const wy = waveH(f.x, f.y, t);
    const wig = Math.sin(t * 8 + f.id) * 0.15;
    g.rotation.set(0, -(f.a + wig), 0);
    if (f.k === 0) {
      const F = FISH[f.sp];
      const want = f.busy || F.rare ? fishMat(f.sp) : darkFishMat;
      if (g.userData.mat !== want) { g.userData.mat = want; g.traverse((m) => { if (m.isMesh) m.material = want; }); }
      g.position.set(f.x, wy - (f.busy ? 3 : 7), f.y);
    } else {
      const H = HOSTILE[f.sp];
      const dived = f.flag & 2;
      const targetY = dived ? wy - H.size * 1.6 : wy - H.size * 0.15;
      g.position.set(f.x, g.userData.y === undefined ? targetY : g.userData.y + (targetY - g.userData.y) * 0.12, f.y);
      g.userData.y = g.position.y;
      if (f.flag & 1) g.rotation.z = 0.12; // charging: lean in
      if (g.userData.segs) {
        const s = g.userData.segS;
        for (const seg of g.userData.segs) seg.position.set(seg.userData.off, Math.sin(t * 2 - seg.userData.i) * s * 0.06, Math.sin(t * 3 - seg.userData.i * 0.7) * s * 0.25);
      }
      if (g.userData.arms) for (const arm of g.userData.arms) arm.rotation.y = Math.sin(t * 5 + arm.userData.i) * 0.35;
      if (g.userData.ring) { g.userData.ring.position.y = wy - g.position.y + 2; g.userData.ring.material.opacity = dived ? 0.2 : 0.35 + 0.2 * Math.sin(t * 4); }
    }
  }
  for (const [id, g] of fishObjs) if (!fseen.has(id)) { scene.remove(g); fishObjs.delete(id); }

  // harpoons
  const shots = C.shots;
  while (shotObjs.length < shots.length) { const m = new THREE.Mesh(shotGeo, shotMat); scene.add(m); shotObjs.push(m); }
  shotObjs.forEach((m, i) => {
    const s = shots[i];
    m.visible = !!s;
    if (s) { m.position.set(s.x, waveH(s.x, s.y, t) + 10, s.y); m.rotation.set(0, -s.a, 0); }
  });

  // particles
  const pa = pGeo.attributes.position.array, ca = pGeo.attributes.color.array;
  let n = 0;
  for (const f of C.fx) {
    if (n >= MAXP) break;
    pa[n * 3] = f.x; pa[n * 3 + 1] = 14 + (1 - f.life) * 20; pa[n * 3 + 2] = f.y;
    tmpColor.set(f.c);
    ca[n * 3] = tmpColor.r; ca[n * 3 + 1] = tmpColor.g; ca[n * 3 + 2] = tmpColor.b;
    n++;
  }
  pGeo.setDrawRange(0, n);
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;

  // slam warnings
  while (warnObjs.length < C.warns.length) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.96, 1, 64), warnMat());
    const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 48), warnMat());
    for (const m of [ring, fill]) { m.rotation.x = -Math.PI / 2; m.renderOrder = 5; scene.add(m); }
    ring.material.opacity = 0.9;
    warnObjs.push({ ring, fill });
  }
  warnObjs.forEach((o, i) => {
    const w = C.warns[i];
    o.ring.visible = o.fill.visible = !!w;
    if (!w) return;
    const k = 1 - w.t / w.max;
    o.ring.position.set(w.x, 14, w.y); o.ring.scale.setScalar(w.r);
    o.fill.position.set(w.x, 14, w.y); o.fill.scale.setScalar(Math.max(1, w.r * k));
    o.fill.material.opacity = 0.2 + 0.15 * Math.sin(t * 20);
  });

  // world animation
  for (const b of beacons) {
    if (b.userData.x !== undefined) b.position.y = waveH(b.userData.x, b.userData.z, t) + 1;
    else if (b.userData.d) b.position.y = waveH(b.position.x, b.position.z, t) + 1;
    else b.material.opacity = 0.6 + 0.4 * Math.sin(t * 3);
  }
  for (const v of vents) v.m.opacity = 0.35 + 0.3 * Math.sin(t * 2 + v.s * 30);
  for (const l of lavaMats) l.color.setHSL(0.07, 1, 0.45 + 0.08 * Math.sin(t * 3));
}

// ---------- overlay: names, health bars, floating text, minimap ----------
function overlay(t) {
  const cx = C.cx, W = C.W, H = C.H;
  cx.setTransform(1, 0, 0, 1, 0, 0);
  cx.clearRect(0, 0, C.cv.width, C.cv.height);
  cx.setTransform(C.DPR, 0, 0, C.DPR, 0, 0);
  cx.textAlign = 'center';
  for (const p of C.players.values()) {
    if (p.dead) continue;
    const s = project(p.x, waveH(p.x, p.y, t) + 34, p.y);
    if (!s) continue;
    const info = C.names.get(p.id) || { name: '?', color: '#ccc' };
    cx.font = 'bold 13px system-ui';
    cx.fillStyle = 'rgba(0,0,0,0.5)'; cx.fillText(info.name, s.x + 1, s.y - 7);
    cx.fillStyle = p.id === C.myId ? '#fff' : info.color; cx.fillText(info.name, s.x, s.y - 8);
    if (p.hp < p.mh) {
      cx.fillStyle = 'rgba(0,0,0,0.5)'; cx.fillRect(s.x - 18, s.y - 3, 36, 4);
      cx.fillStyle = '#51cf66'; cx.fillRect(s.x - 18, s.y - 3, 36 * p.hp / p.mh, 4);
    }
    if (p.line && p.line.s === 3 && p.bob) {
      const b = project(p.bob.x, 30, p.bob.y);
      if (b) {
        const jump = Math.abs(Math.sin(t * 10)) * 6;
        cx.font = '900 30px system-ui';
        cx.fillStyle = '#000'; cx.fillText('!', b.x + 1, b.y - jump + 1);
        cx.fillStyle = '#ffd43b'; cx.fillText('!', b.x, b.y - jump);
      }
    }
  }
  for (const f of C.fish.values()) {
    if (f.k !== 1) continue;
    const Hd = HOSTILE[f.sp];
    const s = project(f.x, Hd.size * 1.4 + 16, f.y);
    if (!s || s.x < -50 || s.x > W + 50 || s.y < -50 || s.y > H + 50) continue;
    if (Hd.boss) {
      if (f.flag & 2) continue;
      cx.font = 'bold 14px system-ui';
      cx.fillStyle = 'rgba(0,0,0,0.55)'; cx.fillText(Hd.name, s.x + 1, s.y + 1);
      cx.fillStyle = Hd.mini ? '#ffc078' : '#d0bfff'; cx.fillText(Hd.name, s.x, s.y);
    } else if (f.hp < 100) {
      cx.fillStyle = 'rgba(0,0,0,0.5)'; cx.fillRect(s.x - 16, s.y, 32, 4);
      cx.fillStyle = '#ff6b6b'; cx.fillRect(s.x - 16, s.y, 32 * f.hp / 100, 4);
    }
  }
  cx.font = '800 18px system-ui';
  for (const tx of C.texts) {
    const s = project(tx.x, 30 + (1.6 - tx.life) * 30, tx.y);
    if (!s) continue;
    cx.globalAlpha = Math.min(1, tx.life);
    cx.fillStyle = '#000'; cx.fillText(tx.text, s.x + 1, s.y + 1);
    cx.fillStyle = tx.c; cx.fillText(tx.text, s.x, s.y);
  }
  cx.globalAlpha = 1;
  if (C.hurtFlash > 0) {
    const g = cx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.7);
    g.addColorStop(0, 'rgba(255,0,0,0)'); g.addColorStop(1, `rgba(255,0,0,${C.hurtFlash})`);
    cx.fillStyle = g; cx.fillRect(0, 0, W, H);
  }
  if (C.joined) C.drawMinimap();
}

const target = new THREE.Color();
let lastW = 0, lastH = 0;
C.hooks.render = () => {
  const t = C.time, W = C.W, H = C.H;
  if (W !== lastW || H !== lastH) {
    lastW = W; lastH = H;
    renderer.setPixelRatio(C.DPR);
    renderer.setSize(W, H, false);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    camera.aspect = W / H; camera.updateProjectionMatrix();
  }
  // follow camera: behind and above the boat, north is "up" on screen so WASD feels the same as 2D
  const narrow = W < H ? 1.35 : 1;
  const dist = 470 * zoom * narrow;
  const sx = (Math.random() - 0.5) * C.shake, sz = (Math.random() - 0.5) * C.shake;
  camera.position.set(C.cam.x + sx, dist * 0.92, C.cam.y + dist * 0.72 + sz);
  camera.lookAt(C.cam.x + sx, 0, C.cam.y - 30 + sz);
  camera.updateMatrixWorld();

  // sky and light follow the zone you're in
  const z = zoneAt(C.local.x, C.local.y);
  target.set(SKY[z]);
  skyColor.lerp(target, 0.03);
  scene.fog.color.copy(skyColor);
  scene.fog.near = dist * 1.6; scene.fog.far = dist * 4.4;
  hemi.intensity += (2.2 * LIGHT[z] - hemi.intensity) * 0.03;
  waterUniforms.uLight.value += (Math.max(0.75, LIGHT[z]) - waterUniforms.uLight.value) * 0.03;
  waterUniforms.uTime.value = t;
  waterUniforms.uFog.value.copy(skyColor);
  waterUniforms.uFogNear.value = scene.fog.near; waterUniforms.uFogFar.value = scene.fog.far;
  waterUniforms.uCam.value.copy(camera.position);

  // cast range + aim (desktop, idle, out of harbor)
  const me = C.players.get(C.myId);
  const idle = me && !me.dead && !me.line && !C.isTouch && !inHarbor(C.local.x, C.local.y);
  rangeRing.visible = aim.visible = !!idle;
  if (idle) {
    rangeRing.position.set(C.local.x, 13, C.local.y);
    const m = C.hooks.pick(C.input.mouseX, C.input.mouseY);
    const d = Math.hypot(m.x - C.local.x, m.y - C.local.y), k = d > CAST_RANGE ? CAST_RANGE / d : 1;
    aim.position.set(C.local.x + (m.x - C.local.x) * k, 14, C.local.y + (m.y - C.local.y) * k);
  }

  sync(t);
  renderer.render(scene, camera);
  overlay(t);
};

// Show which renderer is running on the join screen once everything has loaded.
document.body.classList.add('three-ready');
