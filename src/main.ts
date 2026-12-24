import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BANDS, Ears, ease } from './ears';
import * as G from './glsl';
import { BULBS, dune, HANGING, LX, LZ, noise, RIM, SNOW, strings, type V3 } from './place';
import { Pass, Sand } from './sand';
import { Sound } from './sound';
import './style.css';
import { Flock, NODES, WORMS } from './worms';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Missing #app in index.html');

const gl = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', depth: false });
gl.autoClear = false;
gl.outputColorSpace = THREE.LinearSRGBColorSpace;
app.append(gl.domElement);
if (!gl.extensions.has('EXT_color_buffer_float')) {
  document.body.classList.add('unable');
  throw new Error('This browser cannot draw into floating point textures, which the sand needs.');
}

const ears = new Ears();
const sound = new Sound();
const flock = new Flock();
const lights = strings();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(27, 1, 0.5, 80);

// ---------------------------------------------------------------- what every shader knows

const loader = new THREE.TextureLoader();
const picture = (name: string, tile = true): THREE.Texture => {
  const t = loader.load(`./tex/${name}.jpg`);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = tile ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
};

const PAINT = [new THREE.Color(1, 0.5, 0.14), new THREE.Color(1, 0.07, 0.03), new THREE.Color(1, 0.62, 0.3), new THREE.Color(0.06, 0.75, 0.16), new THREE.Color(0.08, 0.24, 1)];
const POWER = [1, 1.15, 0.9, 0.85, 1.35];
const paint = lights.bulbs.map((b) => PAINT[b.hue]!);
const top = new THREE.WebGLRenderTarget(384, 256, { type: THREE.HalfFloatType });

const shared: Record<string, THREE.IUniform> = {
  uBP: { value: lights.bulbs.map((b) => new THREE.Vector3(...b.at)) },
  uBC: { value: lights.bulbs.map(() => new THREE.Vector3()) },
  uLive: { value: lights.bulbs.map(() => new THREE.Vector3()) },
  uPaint: { value: paint.map((c) => new THREE.Vector3(c.r, c.g, c.b)) },
  uTop: { value: top.texture },
  uPack: { value: null },
  uVis: { value: null },
  uKeyDir: { value: new THREE.Vector3(-0.8, 0.27, -0.5).normalize() },
  uKeyCol: { value: new THREE.Vector3(1, 0.6, 0.3).multiplyScalar(0.62) },
  uSky: { value: new THREE.Vector3(0.05, 0.085, 0.17).multiplyScalar(0.66) },
  uGlowSum: { value: new THREE.Vector3() },
  uTime: { value: 0 },
  uPhoto: { value: picture('sky', false) },
  uTurn: { value: 0.08 },
  uSpice: { value: new THREE.Vector3() },
  uSpark: { value: 0 },
  uShake: { value: 0 },
  uPx: { value: 1 },
};
const sand = new Sand(gl, top.texture, shared.uBP!);
shared.uPack!.value = sand.pack.texture;
shared.uVis!.value = sand.vis.texture;

const material = (vertexShader: string, fragmentShader: string, more: Record<string, THREE.IUniform> = {}, rest: THREE.ShaderMaterialParameters = {}): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...shared, ...more }, ...rest });
const add = (geometry: THREE.BufferGeometry, m: THREE.Material, order = 0): THREE.Mesh => {
  const mesh = new THREE.Mesh(geometry, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  scene.add(mesh);
  return mesh;
};

// ---------------------------------------------------------------- the place

add(new THREE.PlaneGeometry(1, 1, 540, 360), material(G.groundVert, G.groundFrag, { uRipple: { value: picture('aerial_beach_01_nor_gl') } }, { side: THREE.DoubleSide }));
add(new THREE.SphereGeometry(1, 32, 20), material(G.skyVert, G.skyFrag, {}, { side: THREE.BackSide, depthWrite: false }), 5);

const THICK = 0.3;
const wood = material(G.plainVert, G.woodFrag, { uWood: { value: picture('rough_wood_diff') }, uWoodN: { value: picture('rough_wood_nor_gl') } });
{
  const boards: THREE.BufferGeometry[] = [];
  const high = (RIM - SNOW + 0.3) / 2;
  // Boards with a soft edge: a rounded outline pushed along the length.
  const board = (length: number, x: number, y: number, z: number, turned: boolean): void => {
    const s = new THREE.Shape(), a = THICK / 2, b = high / 2 - 0.006, r = 0.035;
    s.moveTo(-a + r, -b); s.lineTo(a - r, -b); s.quadraticCurveTo(a, -b, a, -b + r); s.lineTo(a, b - r); s.quadraticCurveTo(a, b, a - r, b);
    s.lineTo(-a + r, b); s.quadraticCurveTo(-a, b, -a, b - r); s.lineTo(-a, -b + r); s.quadraticCurveTo(-a, -b, -a + r, -b);
    const g = new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false, curveSegments: 5, steps: 1 });
    g.translate(0, 0, -length / 2);
    if (!turned) g.rotateY(Math.PI / 2);
    g.translate(x, y, z);
    boards.push(g);
  };
  for (let k = 0; k < 2; k++) {
    const y = RIM - high * (k + 0.5);
    for (const s of [-1, 1]) {
      board(LX + THICK * 2 + (k ? 0 : 0.14), 0, y, s * (LZ / 2 + THICK / 2), false);
      board(LZ, s * (LX / 2 + THICK / 2), y, 0, true);
    }
  }
  for (const [x, y, z] of lights.poles) {
    const h = y - SNOW + 0.4;
    const g = new THREE.CylinderGeometry(0.045, 0.055, h, 12).toNonIndexed();
    g.translate(x * 1.022, y - h / 2 + 0.06, z * 1.03);
    boards.push(g);
  }
  add(mergeGeometries(boards)!, wood);
}

const snowMaterial = material(G.plainVert, G.snowFrag, { uSnowN: { value: picture('snow_02_nor_gl') } }, { side: THREE.DoubleSide });
{
  const ground = new THREE.PlaneGeometry(1, 1, 220, 220);
  ground.rotateX(-Math.PI / 2);
  const p = ground.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    // Finer near the box.
    const u = p.getX(i) * 2, v = p.getZ(i) * 2;
    const x = 12 * u + 28 * u ** 3, z = 12 * v + 28 * v ** 3;
    const box = Math.max(Math.abs(x) - LX / 2 - THICK, Math.abs(z) - LZ / 2 - THICK);
    const drift = 0.34 * Math.exp(-Math.max(0, box) * 1.6) * (0.4 + noise(x * 0.7, z * 0.7));
    const y = box < -0.05 ? SNOW - 1 : SNOW - 0.12 + drift + 0.34 * noise(x * 0.3 + 5, z * 0.3) + 0.06 * noise(x * 1.7, z * 1.7);
    p.setXYZ(i, x, y, z);
  }
  ground.computeVertexNormals();
  add(ground, snowMaterial);

  // What has settled on the boards, thick in some places and rubbed off in others.
  const caps: THREE.BufferGeometry[] = [];
  const cap = (length: number, cx: number, cz: number, turned: boolean, seed: number): void => {
    const g = new THREE.PlaneGeometry(1, 1, 14, Math.round(length * 26));
    const q = g.getAttribute('position');
    for (let i = 0; i < q.count; i++) {
      const s = q.getX(i) * 2, t = q.getY(i) * length;
      const heap = 0.02 + 0.2 * Math.max(0, noise(t * 0.7 + seed, seed) * 0.8 + noise(t * 2.6, seed + 3) * 0.35 - 0.24);
      const end = Math.min(1, (length / 2 - Math.abs(t)) * 5);
      const wide = (THICK / 2) * (0.78 + 0.34 * noise(t * 3.1 + 40, seed + (s > 0 ? 9 : 2)));
      const y = RIM - 0.02 + heap * end * (1 - Math.abs(s) ** 2.6) + 0.012 * noise(t * 14, s * 5) - 0.02 * Math.abs(s) ** 6;
      const x = s * wide;
      if (turned) q.setXYZ(i, cx + x, y, t); else q.setXYZ(i, t, y, cz - x);
    }
    g.computeVertexNormals();
    caps.push(g);
  };
  cap(LX + 0.7, 0, -LZ / 2 - THICK / 2, false, 3);
  cap(LX + 0.7, 0, LZ / 2 + THICK / 2, false, 11);
  cap(LZ, -LX / 2 - THICK / 2, 0, true, 23);
  cap(LZ, LX / 2 + THICK / 2, 0, true, 37);
  const caps_ = mergeGeometries(caps)!;
  add(caps_, snowMaterial);
}

// ---------------------------------------------------------------- lights

const SMALL = 0.82;
{
  const outline = [[0, -0.2], [0.02, -0.19], [0.045, -0.16], [0.066, -0.115], [0.077, -0.065], [0.074, -0.02], [0.058, 0.02], [0.044, 0.045], [0.046, 0.046], [0.046, 0.12], [0.03, 0.13], [0, 0.13]];
  const curve = new THREE.SplineCurve(outline.map(([x, y]) => new THREE.Vector2(x! * SMALL, y! * SMALL)));
  const lathe = new THREE.LatheGeometry(curve.getPoints(40), 28);
  const g = new THREE.InstancedBufferGeometry();
  g.index = lathe.index;
  g.setAttribute('position', lathe.getAttribute('position'));
  g.setAttribute('normal', lathe.getAttribute('normal'));
  g.setAttribute('aI', new THREE.InstancedBufferAttribute(Float32Array.from({ length: BULBS }, (_, i) => i), 1));
  g.setAttribute('aDown', new THREE.InstancedBufferAttribute(new Float32Array(lights.bulbs.flatMap((b) => b.down)), 3));
  g.instanceCount = BULBS;
  add(g, material(G.bulbVert, G.bulbFrag, {}, { side: THREE.DoubleSide }));

  const halo = new THREE.InstancedBufferGeometry();
  const q = new THREE.PlaneGeometry(1, 1);
  halo.index = q.index;
  halo.setAttribute('position', q.getAttribute('position'));
  halo.setAttribute('aI', g.getAttribute('aI'));
  halo.instanceCount = BULBS;
  add(halo, material(G.haloVert, G.haloFrag, {}, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 20);
}

/** A wire along a path; it can be laid anew when the path moves. */
class Wire {
  readonly geometry = new THREE.BufferGeometry();
  constructor(readonly path: V3[], private readonly r: number) {
    const n = path.length;
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 18), 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 18), 3));
    const index: number[] = [];
    for (let i = 0; i + 1 < n; i++) for (let k = 0; k < 6; k++) {
      const a = i * 6 + k, b = i * 6 + ((k + 1) % 6);
      index.push(a, b, a + 6, b, b + 6, a + 6);
    }
    this.geometry.setIndex(index);
    this.lay();
    add(this.geometry, material(G.plainVert, G.wireFrag, {}, { side: THREE.DoubleSide }));
  }
  lay(): void {
    const p = this.geometry.getAttribute('position'), q = this.geometry.getAttribute('normal');
    const t = new THREE.Vector3(), s = new THREE.Vector3(), u = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    this.path.forEach((c, i) => {
      const a = this.path[Math.max(0, i - 1)]!, b = this.path[Math.min(this.path.length - 1, i + 1)]!;
      t.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      s.crossVectors(t, up).normalize();
      u.crossVectors(s, t);
      for (let k = 0; k < 6; k++) {
        const w = (k / 6) * 6.2832, x = Math.cos(w), y = Math.sin(w);
        q.setXYZ(i * 6 + k, s.x * x + u.x * y, s.y * x + u.y * y, s.z * x + u.z * y);
        p.setXYZ(i * 6 + k, c[0] + (s.x * x + u.x * y) * this.r, c[1] + (s.y * x + u.y * y) * this.r, c[2] + (s.z * x + u.z * y) * this.r);
      }
    });
    p.needsUpdate = q.needsUpdate = true;
  }
}
for (const w of lights.wires) new Wire(w, 0.013);
const buried = new Wire(lights.buried.path, 0.013);
const flat = lights.buried.path.map((p) => p[1]);
const raised = new Float32Array(flat.length);

{
  // Other people's lights, far away among the trees.
  const n = 90, at = new Float32Array(n * 3), far = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const tree = Math.floor(i / 9), a = tree * 0.67 + (noise(i * 7.3, 1) - 0.5) * 0.3, d = 34 + 8 * noise(tree * 3.1, 5);
    at.set([Math.cos(a) * d, 0.6 + 6.5 * noise(i * 3.7, 9) ** 1.3, Math.sin(a) * d], i * 3);
    const c = PAINT[noise(i * 5.1, 2) > 0.62 ? i % 5 : 0]!;
    far.set([c.r, c.g, c.b, noise(i * 9.1, 4)], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(at, 3));
  g.setAttribute('aFar', new THREE.BufferAttribute(far, 4));
  const points = new THREE.Points(g, material(G.farVert, G.farFrag, { uLoud: { value: 0 } }, { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  points.frustumCulled = false;
  points.renderOrder = 6;
  scene.add(points);
}

// ---------------------------------------------------------------- worms

const spine = new THREE.DataTexture(flock.spine, NODES, WORMS, THREE.RGBAFormat, THREE.FloatType);
const frame = new THREE.DataTexture(flock.frame, NODES, WORMS, THREE.RGBAFormat, THREE.FloatType);
const wormUniforms = { uSpine: { value: spine }, uFrame: { value: frame }, uWorm: { value: flock.worms.map((w) => new THREE.Vector4(w.length, w.r, 0, 0)) } };
const above = new THREE.Scene();
{
  const ALONG = 300, AROUND = 56, ROWS = 5, TEETH = 60;
  const skin: number[] = [], side: number[] = [], index: number[] = [];
  for (let i = 0; i <= ALONG; i++) for (let k = 0; k <= AROUND; k++) {
    skin.push(i / ALONG, (k / AROUND) * Math.PI * 2, 0, 0);
    side.push(0, 0, 0);
    if (i < ALONG && k < AROUND) {
      const a = i * (AROUND + 1) + k, b = a + AROUND + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const skinOnly = index.length;
  for (let r = 0; r < ROWS; r++) for (let k = 0; k < TEETH; k++) {
    const angle = ((k + (r % 2) * 0.5 + 0.3 * noise(k * 3.3, r * 7.7)) / TEETH) * Math.PI * 2;
    const first = skin.length / 4;
    for (let s = 0; s <= 4; s++) for (const d of [-1, 1]) { skin.push(r / (ROWS - 1), angle, 1, s / 4); side.push(d, 0, 0); }
    for (let s = 0; s < 4; s++) { const a = first + s * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const make = (count: number): THREE.InstancedBufferGeometry => {
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(index.slice(0, count));
    g.setAttribute('position', new THREE.Float32BufferAttribute(side, 3));
    g.setAttribute('aSkin', new THREE.Float32BufferAttribute(skin, 4));
    g.setAttribute('aWorm', new THREE.InstancedBufferAttribute(Float32Array.from({ length: WORMS }, (_, i) => i), 1));
    g.instanceCount = WORMS;
    return g;
  };
  add(make(index.length), material(G.wormVert(false), G.wormFrag, wormUniforms, { side: THREE.DoubleSide }));
  const shadow = new THREE.Mesh(make(skinOnly), material(G.wormVert(true), G.wormTopFrag, wormUniforms, { side: THREE.DoubleSide }));
  shadow.frustumCulled = false;
  above.add(shadow);
}

// The thumper, for the season.
const cane = new THREE.Group();
{
  const rod = new THREE.CylinderGeometry(0.045, 0.045, 0.62, 20, 1), foot = new THREE.CylinderGeometry(0.075, 0.02, 0.16, 20), hammer = new THREE.CylinderGeometry(0.085, 0.085, 0.09, 20);
  rod.translate(0, 0.36, 0);
  const paintAs = (g: THREE.BufferGeometry, kind: number): THREE.BufferGeometry =>
    g.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(kind), 1));
  const m = material(G.plainVert, G.caneFrag);
  const parts = [paintAs(rod, 1), paintAs(foot, 0), paintAs(hammer, 0)].map((g) => { const x = new THREE.Mesh(g, m); x.frustumCulled = false; cane.add(x); return x; });
  cane.userData.hammer = parts[2];
  cane.visible = false;
  scene.add(cane);
}

// ---------------------------------------------------------------- what flies

const GRAINS = 5200, PUFFS = 700, DUST = GRAINS + PUFFS;
const dustAt = new Float32Array(DUST * 3).fill(-9), dustIs = new Float32Array(DUST * 4), dustV = new Float32Array(DUST * 4);
for (let i = 0; i < DUST; i++) dustIs.set([0, 1, i < GRAINS ? 0 : 1, Math.random()], i * 4);
const dustGeometry = new THREE.BufferGeometry();
{
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustAt, 3));
  dustGeometry.setAttribute('aDust', new THREE.BufferAttribute(dustIs, 4));
  const m = material(G.dustVert, G.dustFrag, {}, { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const points = new THREE.Points(dustGeometry, m);
  points.frustumCulled = false;
  points.renderOrder = 15;
  scene.add(points);

  const n = 1500, flakes = Float32Array.from({ length: n * 4 }, () => Math.random());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aFlake', new THREE.BufferAttribute(flakes, 4));
  const snow = new THREE.Points(g, material(G.flakeVert, G.flakeFrag, { uFocus: { value: 13 }, uBlur: { value: 0 }, uWind: { value: 0 } }, { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
  snow.frustumCulled = false;
  snow.renderOrder = 30;
  snow.name = 'snow';
  scene.add(snow);
}
let grainAt = 0, puffAt = 0, moved = 0;
const rand = (a: number): number => (Math.random() - 0.5) * 2 * a;
const grain = (x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number): void => {
  const i = grainAt++ % GRAINS;
  dustAt.set([x, y, z], i * 3);
  dustV.set([vx, vy, vz, 1 / life], i * 4);
  dustIs[i * 4] = size; dustIs[i * 4 + 1] = 0;
};
const puff = (x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number): void => {
  const i = GRAINS + (puffAt++ % PUFFS);
  dustAt.set([x, y, z], i * 3);
  dustV.set([vx, vy, vz, 1 / life], i * 4);
  dustIs[i * 4] = size; dustIs[i * 4 + 1] = 0;
};
const often = (x: number): number => Math.floor(x) + (Math.random() < x % 1 ? 1 : 0);

const splash = (x: number, y: number, z: number, r: number, amount: number, vx: number, vz: number): void => {
  moved += amount * r;
  for (let i = often(amount * (20 + 170 * r)); i > 0; i--) {
    const a = Math.random() * 6.283, d = r * (0.9 + 0.35 * Math.random()), v = 0.25 + 1.5 * Math.sqrt(r) * Math.random();
    grain(x + Math.cos(a) * d, y + 0.02 + Math.random() * r * 0.4, z + Math.sin(a) * d,
      Math.cos(a) * v * 0.6 + vx * 0.4, v * (0.7 + Math.random()), Math.sin(a) * v * 0.6 + vz * 0.4, 0.006 + 0.012 * Math.random(), 0.5 + 0.7 * Math.random());
  }
  for (let i = often(amount * (2 + 15 * r)); i > 0; i--) {
    const a = Math.random() * 6.283;
    puff(x + Math.cos(a) * r, y + r * 0.2, z + Math.sin(a) * r, Math.cos(a) * 0.2 + vx * 0.25, 0.12 + 0.35 * r * Math.random(), Math.sin(a) * 0.2 + vz * 0.25,
      r * (0.8 + Math.random()), 1.2 + 2.2 * Math.random());
  }
};

const fly = (dt: number): void => {
  // Every blow makes the whole surface jump a little, hiss lifts dust off the crests.
  for (let i = often(ears.bass.hit * 420 + ears.high.hit * 60); i > 0; i--) {
    const x = rand(LX / 2 - 0.1), z = rand(LZ / 2 - 0.1);
    grain(x, dune(x, z) + 0.02, z, rand(0.15), (0.5 + 1.1 * Math.random()) * (0.4 + ears.bass.hit), rand(0.15), 0.006 + 0.009 * Math.random(), 0.8);
  }
  const wind = ears.noisy * ears.loud;
  for (let i = often(wind * dt * 130); i > 0; i--) {
    const x = rand(LX / 2 - 0.5), z = rand(LZ / 2 - 0.4), y = dune(x, z);
    if (y < 0.55) continue;
    puff(x, y + 0.03, z, 0.9 + Math.random(), 0.05, 0.35, 0.16 + 0.2 * Math.random(), 1.4);
    grain(x, y + 0.03, z, 1.2 + Math.random(), 0.3 * Math.random(), 0.5, 0.008, 0.7);
  }
  for (let i = 0; i < DUST; i++) {
    const o = i * 4;
    if (dustIs[o + 1]! >= 1) continue;
    dustIs[o + 1] = dustIs[o + 1]! + dustV[o + 3]! * dt;
    const drag = i < GRAINS ? Math.exp(-dt * 0.8) : Math.exp(-dt * 1.7);
    dustV[o] = dustV[o]! * drag; dustV[o + 2] = dustV[o + 2]! * drag;
    dustV[o + 1] = dustV[o + 1]! * drag - (i < GRAINS ? 5.2 * dt : 0);
    for (let c = 0; c < 3; c++) dustAt[i * 3 + c] = dustAt[i * 3 + c]! + dustV[o + c]! * dt;
    if (i < GRAINS && dustV[o + 1]! < 0) {
      const x = dustAt[i * 3]!, z = dustAt[i * 3 + 2]!;
      if (dustAt[i * 3 + 1]! < (Math.abs(x) < LX / 2 && Math.abs(z) < LZ / 2 ? dune(x, z) : SNOW)) dustIs[o + 1] = 1;
    }
  }
  dustGeometry.getAttribute('position').needsUpdate = dustGeometry.getAttribute('aDust').needsUpdate = true;
};

// ---------------------------------------------------------------- the lights, which are the spectrum

const live = new Float32Array(BULBS);
const past = new Float32Array(120); // loudness, 60 a second, for the string in the sand
let pastAt = 0, pastClock = 0;
const shine = (dt: number, time: number): void => {
  pastClock += dt;
  while (pastClock > 1 / 60) {
    pastClock -= 1 / 60;
    past[pastAt++ % 120] = Math.min(1, ears.loud * 0.55 + 0.9 * Math.max(ears.bass.glow, ears.mid.glow * 0.7));
  }
  const listening = Math.min(1, ears.energy * 8);
  const sum = shared.uGlowSum!.value as THREE.Vector3;
  sum.set(0, 0, 0);
  lights.bulbs.forEach((b, i) => {
    let want: number;
    if (b.delay < 0) {
      const f = b.band, k = Math.min(BANDS - 2, Math.floor(f));
      want = Math.max(ears.bands[k]! * (1 - (f - k)), ears.bands[k + 1]! * (f - k));
      want = 1.9 * want ** 1.3 + 0.35 * ears.high.glow * ((i * 7 + Math.floor(time * 12)) % 5 === 0 ? 1 : 0);
    } else want = 1.5 * past[(pastAt - 1 - Math.round(b.delay * 60) + 240) % 120]! ** 1.4;
    // Left alone they breathe, each at its own pace.
    const idle = 0.34 + 0.16 * Math.sin(time * (0.5 + 0.13 * (i % 7)) + i * 2.4);
    want = want + idle * (1 - 0.72 * listening);
    live[i] = live[i]! + (want - live[i]!) * ease(dt, want > live[i]! ? 0.018 : 0.075);
    const c = paint[i]!, p = POWER[b.hue]! * live[i]! * (b.delay < 0 ? 1 : 0.5);
    (shared.uBC!.value as THREE.Vector3[])[i]!.set(c.r, c.g, c.b).multiplyScalar(p * 0.72);
    (shared.uLive!.value as THREE.Vector3[])[i]!.set(c.r, c.g, c.b).multiplyScalar(live[i]! * POWER[b.hue]! * 5);
    sum.x += c.r * p / BULBS; sum.y += c.g * p / BULBS; sum.z += c.b * p / BULBS;
  });

  // Spice: amber for low and dark sounds, white gold for bright ones, and for a whistle the blue of the eyes of those who
  // live on it.
  const whistle = ears.voiced * Math.min(1, Math.max(0, Math.log2((ears.pitch || 1) / 650) / 0.8));
  const c = new THREE.Color(1, 0.24, 0.03).lerp(new THREE.Color(1, 0.55, 0.18), ears.bright).lerp(new THREE.Color(0.07, 0.3, 1), whistle);
  const s = 0.10 + 1.6 * ears.energy * (0.35 + 0.65 * ears.mid.glow) + 1.3 * ears.voiced * ears.loud;
  (shared.uSpice!.value as THREE.Vector3).set(c.r, c.g, c.b).multiplyScalar(s * 1.6);
  shared.uSpark!.value = Math.min(1, ears.high.glow + ears.bright * ears.loud);
  shared.uShake!.value = ears.bass.glow;

  // The buried string rides on the backs of those who pass below.
  const { path } = lights.buried;
  path.forEach((p, i) => {
    let lift = 0;
    for (const w of flock.worms) for (let n = 0; n < NODES; n += 5) {
      const dx = w.nodes[n * 3]! - p[0], dz = w.nodes[n * 3 + 2]! - p[2], d2 = (dx * dx + dz * dz) / (w.r * w.r);
      if (d2 > 7) continue;
      const over = w.nodes[n * 3 + 1]! + w.r - flat[i]!;
      if (over > -w.r && over < w.r * 3) lift = Math.max(lift, Math.exp(-d2 * 0.75) * Math.max(over + 0.03, w.r * 0.9 * Math.exp((over / w.r) * 1.3)));
    }
    raised[i] = raised[i]! + (Math.min(lift, 0.5) - raised[i]!) * ease(dt, lift > raised[i]! ? 0.05 : 0.35);
  });
  // A wire does not bend sharply.
  for (let pass = 0; pass < 10; pass++) {
    let before = raised[0]!;
    for (let i = 1; i + 1 < raised.length; i++) {
      const own = raised[i]!;
      raised[i] = 0.25 * before + 0.5 * own + 0.25 * raised[i + 1]!;
      before = own;
    }
  }
  path.forEach((p, i) => { p[1] = flat[i]! + raised[i]!; });
  buried.lay();
  for (let i = HANGING; i < BULBS; i++) (shared.uBP!.value as THREE.Vector3[])[i]!.y = path[4 + (i - HANGING) * 8]![1] + 0.065;
};

// ---------------------------------------------------------------- camera and lens

const orbit = new OrbitControls(camera, gl.domElement);
orbit.enableDamping = true;
orbit.dampingFactor = 0.05;
orbit.enablePan = false;
orbit.minDistance = 5;
orbit.maxDistance = 26;
orbit.minPolarAngle = 0.35;
orbit.maxPolarAngle = 1.46;
orbit.target.set(0, 0.95, 0);
let touched = -99;
orbit.addEventListener('start', () => { touched = clock; });
orbit.addEventListener('end', () => { touched = clock; });

let color: THREE.WebGLRenderTarget, sharp: THREE.WebGLRenderTarget, chain: THREE.WebGLRenderTarget[], back: THREE.WebGLRenderTarget[];
const lens = new Pass(G.dofFrag, { uCol: { value: null }, uDepth: { value: null }, uTexel: { value: new THREE.Vector2() }, uNear: { value: camera.near }, uFar: { value: camera.far }, uFocus: { value: 13 }, uBlur: { value: 0 }, uMax: { value: 16 } });
const down = new Pass(G.downFrag, { uCol: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 1 } });
const upward = new Pass(G.upFrag, { uCol: { value: null }, uAdd: { value: null }, uTexel: { value: new THREE.Vector2() } });
const develop = new Pass(G.finalFrag, { uCol: { value: null }, uBloom: { value: null }, uTime: { value: 0 }, uExposure: { value: 1.25 }, uAspect: { value: 1 } });

let quality = Math.min(devicePixelRatio, 1.5);
let home = 14.5;
const resize = (): void => {
  gl.setPixelRatio(quality);
  gl.setSize(innerWidth, innerHeight);
  const w = Math.round(innerWidth * quality), h = Math.round(innerHeight * quality);
  for (const t of [color, sharp, ...(chain ?? []), ...(back ?? [])]) t?.dispose();
  color = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
  sharp = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
  chain = []; back = [];
  for (let i = 1; i <= 6; i++) {
    const half = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(Math.max(2, w >> i), Math.max(2, h >> i), { type: THREE.HalfFloatType, depthBuffer: false });
    chain.push(half()); back.push(half());
  }
  camera.aspect = w / h;
  camera.fov = camera.aspect > 1 ? 27 : 36;
  camera.updateProjectionMatrix();
  home = Math.min(23, Math.max(16.5, 16.5 * (1.7 / camera.aspect) ** 0.75));
  shared.uPx!.value = h / 1080;
  develop.u.uAspect!.value = camera.aspect;
};
resize();
addEventListener('resize', resize);
camera.position.set(Math.sin(0.32) * home * 0.965, home * 0.26, Math.cos(0.32) * home * 0.965);
orbit.update();

let focus = 13;
const render = (time: number, dt: number): void => {
  gl.setRenderTarget(top);
  gl.setClearColor(new THREE.Color(-9, -9, -9), 1);
  gl.clear();
  gl.render(above, camera);
  gl.setClearColor(0x000000, 0);
  sand.light();

  gl.setRenderTarget(color);
  gl.clear();
  gl.render(scene, camera);

  // The lens looks for whoever makes the most of themselves.
  const eye = camera.position, to = new THREE.Vector3(), ahead = camera.getWorldDirection(new THREE.Vector3());
  const held = 1.2 + 40 * Math.max(0, 1 - camera.position.distanceTo(orbit.target) / 11);
  let sum = held, total = held * to.copy(orbit.target).sub(eye).dot(ahead);
  for (const w of flock.worms) {
    if (w.shown < 0.05) continue;
    const weight = w.shown * w.r * (w.state === 'swallow' ? 60 : 16) * (0.3 + w.level);
    total += weight * to.set(w.nodes[0]!, w.nodes[1]!, w.nodes[2]!).sub(eye).dot(ahead);
    sum += weight;
  }
  focus += (total / sum - focus) * ease(dt, 0.6);
  const h = color.height, blur = 0.105 * h * (focus / 13) * 1.35;
  const u = lens.u;
  u.uCol!.value = color.texture; u.uDepth!.value = color.depthTexture;
  (u.uTexel!.value as THREE.Vector2).set(1 / color.width, 1 / color.height);
  u.uFocus!.value = focus; u.uBlur!.value = blur * 0.85; u.uMax!.value = h * 0.0115;
  lens.draw(gl, sharp);
  const snow = (scene.getObjectByName('snow') as THREE.Points).material as THREE.ShaderMaterial;
  snow.uniforms.uFocus!.value = focus;
  snow.uniforms.uBlur!.value = 190;
  snow.uniforms.uWind!.value += dt * (0.25 + 2.5 * ears.noisy * ears.loud);

  let from = sharp;
  chain.forEach((t, i) => {
    down.u.uCol!.value = from.texture;
    (down.u.uTexel!.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
    down.u.uFirst!.value = i === 0 ? 1 : 0;
    down.draw(gl, t);
    from = t;
  });
  for (let i = chain.length - 2; i >= 0; i--) {
    upward.u.uCol!.value = from.texture;
    upward.u.uAdd!.value = chain[i]!.texture;
    (upward.u.uTexel!.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
    upward.draw(gl, back[i]!);
    from = back[i]!;
  }
  develop.u.uCol!.value = sharp.texture;
  develop.u.uBloom!.value = from.texture;
  develop.u.uTime!.value = time;
  develop.draw(gl, null);
};

// ---------------------------------------------------------------- time

let clock = 0, last = performance.now(), slow = 0, lastThump = -1;
const step = (dt: number): void => {
  clock += dt;
  shared.uTime!.value = clock;
  ears.update(sound.source === 'none' && !flock.thumper ? null : sound.analyser, dt);
  moved = 0;
  flock.update(dt, ears, [camera.position.x, camera.position.y, camera.position.z], splash);
  spine.needsUpdate = frame.needsUpdate = true;
  flock.worms.forEach((w, i) => wormUniforms.uWorm.value[i]!.set(w.length, w.r, w.open, w.level));
  fly(dt);
  sound.murmur(Math.min(1, (moved / dt) * 1.2));

  const t = flock.thumper;
  cane.visible = t !== null && t.drop < 0.8;
  if (t) {
    const beat = t.age * 1.6, n = Math.floor(beat), f = beat - n;
    const fall = t.drop * t.drop * 2.5;
    cane.position.set(t.x, t.y - fall + 0.02, t.z);
    cane.rotation.z = t.drop * 0.5;
    (cane.userData.hammer as THREE.Mesh).position.y = 0.2 + 0.42 * (f < 0.8 ? Math.sin((f / 0.8) * Math.PI * 0.5) : 1 - ((f - 0.8) / 0.2) ** 2);
    if (n !== lastThump && !t.eaten) {
      if (n > 0) {
        void sound.thump();
        for (let i = 0; i < 40; i++) { const a = Math.random() * 6.28; grain(t.x + Math.cos(a) * 0.08, t.y + 0.03, t.z + Math.sin(a) * 0.08, Math.cos(a) * 0.5, 0.8 * Math.random(), Math.sin(a) * 0.5, 0.01, 0.6); }
      }
      lastThump = n;
    }
  } else lastThump = -1;

  shine(dt, clock);
  sand.update(dt, clock, ears, flock);

  if (clock - touched > 7) {
    // Nobody holds the camera: it drifts, and leans in when it gets loud.
    const at = camera.position.clone().sub(orbit.target);
    const s = new THREE.Spherical().setFromVector3(at);
    const k = Math.min(1, (clock - touched - 7) / 6) * dt;
    s.theta += (0.42 * Math.sin(clock * 0.045 + 0.7) - s.theta) * 0.12 * k;
    s.phi += (1.31 + 0.05 * Math.sin(clock * 0.07) - s.phi) * 0.15 * k;
    s.radius += (home * (1 - 0.17 * ears.energy) - s.radius) * 0.25 * k;
    camera.position.setFromSpherical(s).add(orbit.target);
  }
  orbit.update();
};
const tick = (now: number): void => {
  requestAnimationFrame(tick);
  const real = (now - last) / 1000;
  last = now;
  if (real <= 0) return;
  step(Math.min(real, 0.05));
  render(clock, Math.min(real, 0.05));
  // Slower machines get fewer pixels, not fewer worms.
  slow = slow * 0.97 + Math.min(real, 0.2) * 0.03;
  if (clock > 4 && slow > 1 / 40 && quality > 0.6) { quality = Math.max(0.6, quality * 0.85); slow = 1 / 60; resize(); }
};
requestAnimationFrame(tick);

// ---------------------------------------------------------------- what one can do

const say = document.querySelector<HTMLElement>('#say')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('#play button')];
const file = document.querySelector<HTMLInputElement>('#file')!;
const show = (): void => {
  for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.source === sound.source));
  document.body.classList.toggle('playing', sound.source !== 'none');
};
const attempt = async (what: () => Promise<void>, hint: string): Promise<void> => {
  try {
    await what();
    say.textContent = hint;
  } catch (e) {
    const name = e instanceof Error ? e.name : '';
    say.textContent = name === 'NotAllowedError' ? 'The browser was not allowed to listen. Try the music instead.'
      : name === 'NotFoundError' ? 'No microphone found. Try the music instead.'
      : e instanceof Error && e.message ? e.message : 'That did not work.';
  }
  show();
};
const HINTS = {
  voice: 'Hum low for the old ones, high for the young. Hold a note. Open your mouth: aaa, ooo. Whistle. Then: shhh.',
  file: 'Your music, only in this browser.',
  tab: 'Listening to the other tab.',
  score: 'Shchedryk, the Carol of the Bells, crossing the deep desert.',
};
const playFile = (f: File): Promise<void> => attempt(() => sound.playFile(f), HINTS.file);
for (const b of buttons) b.addEventListener('click', () => {
  const s = b.dataset.source as keyof typeof HINTS;
  if (sound.source === s) { sound.stop(); say.textContent = 'Click the sand to plant a thumper.'; show(); return; }
  if (s === 'voice') void attempt(() => sound.listen(), HINTS.voice);
  if (s === 'score') void attempt(() => sound.playScore(), HINTS.score);
  if (s === 'tab') void attempt(() => sound.shareTab(), HINTS.tab);
  if (s === 'file') file.click();
});
sound.onend = show;
file.addEventListener('change', () => { const f = file.files?.[0]; if (f) void playFile(f); file.value = ''; });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) void playFile(f); });
if (!('getDisplayMedia' in (navigator.mediaDevices ?? {}))) document.querySelector<HTMLElement>('[data-source=tab]')!.hidden = true;

let pressed: [number, number] = [0, 0];
gl.domElement.addEventListener('pointerdown', (e) => { pressed = [e.clientX, e.clientY]; });
gl.domElement.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 5) return;
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2), camera);
  const p = ray.ray.origin.clone();
  for (let i = 0; i < 900; i++) {
    p.addScaledVector(ray.ray.direction, 0.04);
    if (Math.abs(p.x) < LX / 2 - 0.6 && Math.abs(p.z) < LZ / 2 - 0.6 && p.y < dune(p.x, p.z)) { flock.plant(p.x, p.z); return; }
  }
});

// For checking from the outside: what is heard, who does what, and a way to jump in the music.
Object.assign(window, { sandbox: { ears, flock, sound, camera, orbit, live, setQuality: (q: number) => { quality = q; resize(); }, hold: () => { touched = 1e9; } } });
