import * as THREE from 'three';
import * as G from './glsl';
import { dune, LX, LZ } from './place';
import { NODES, WORMS, type Flock } from './worms';
import type { Ears } from './ears';

const W = 768;
const H = 512;
const STAMPS = 32; // per worm

const quad = new THREE.PlaneGeometry(2, 2);
const still = new THREE.Camera();

/** Draws one shader over a whole target. */
export class Pass {
  private readonly scene = new THREE.Scene();
  readonly u: Record<string, THREE.IUniform>;
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
    this.u = uniforms;
    const m = new THREE.ShaderMaterial({ vertexShader: G.quadVert, fragmentShader, uniforms, depthTest: false, depthWrite: false });
    const mesh = new THREE.Mesh(quad, m);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }
  draw(gl: THREE.WebGLRenderer, to: THREE.WebGLRenderTarget | null): void {
    gl.setRenderTarget(to);
    gl.render(this.scene, still);
  }
}

// Which figure a held note makes: the higher the note, the finer.
const MODES: [number, number][] = [[1, 2], [2, 3], [1, 4], [3, 4], [2, 5], [4, 5], [3, 6], [5, 6], [4, 7], [3, 8], [6, 7], [5, 8]];

/**
 * The sand is a grid of heights on the graphics card. Worms push it up and leave a furrow, it slides when it is too
 * steep, a held note arranges it, wind and time put it back. The same grid carries the spice and a little snow.
 */
export class Sand {
  readonly pack: THREE.WebGLRenderTarget; // height, spice, turned over, snow
  readonly vis: THREE.WebGLRenderTarget;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private readonly force: THREE.WebGLRenderTarget;
  private readonly step: Pass;
  private readonly packing: Pass;
  private readonly seeing: Pass;
  private readonly stamps = new THREE.Scene();
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly what: THREE.InstancedBufferAttribute;
  private mode: [number, number] = MODES[0]!;
  private tone = 0;
  private shake = 0;

  constructor(private readonly gl: THREE.WebGLRenderer, top: THREE.Texture, bulbs: THREE.IUniform) {
    const smooth = gl.extensions.has('OES_texture_float_linear');
    const grid = (type: THREE.TextureDataType, filter: THREE.MagnificationTextureFilter): THREE.WebGLRenderTarget =>
      new THREE.WebGLRenderTarget(W, H, { type, minFilter: filter, magFilter: filter, depthBuffer: false });
    this.a = grid(THREE.FloatType, THREE.NearestFilter);
    this.b = grid(THREE.FloatType, THREE.NearestFilter);
    this.pack = new THREE.WebGLRenderTarget(W, H, {
      type: smooth ? THREE.FloatType : THREE.HalfFloatType,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false,
    });
    this.force = new THREE.WebGLRenderTarget(W / 2, H / 2, { type: THREE.HalfFloatType, depthBuffer: false });
    this.vis = new THREE.WebGLRenderTarget(1024, 512, { depthBuffer: false });

    const heights = new Float32Array(W * H * 4);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      heights[(j * W + i) * 4] = dune(((i + 0.5) / W - 0.5) * LX, ((j + 0.5) / H - 0.5) * LZ);
    }
    const base = new THREE.DataTexture(heights, W, H, THREE.RGBAFormat, THREE.FloatType);
    base.minFilter = base.magFilter = THREE.NearestFilter;
    base.needsUpdate = true;

    this.step = new Pass(G.sandFrag, {
      uState: { value: null }, uBase: { value: base }, uForce: { value: this.force.texture }, uDt: { value: 0 }, uFirst: { value: 1 },
      uTone: { value: 0 }, uHeat: { value: 0 }, uShake: { value: 0 }, uTime: { value: 0 },
      uMode: { value: new THREE.Vector2(1, 2) }, uSize: { value: new THREE.Vector2(W, H) },
    });
    this.packing = new Pass(G.packFrag, { uState: { value: null }, uBase: { value: base } });
    this.seeing = new Pass(G.visFrag, { uPack: { value: this.pack.texture }, uTop: { value: top }, uBP: bulbs });

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.setIndex(quad.index);
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(WORMS * STAMPS * 4), 4);
    this.what = new THREE.InstancedBufferAttribute(new Float32Array(WORMS * STAMPS * 4), 4);
    geometry.setAttribute('aAt', this.at);
    geometry.setAttribute('aWhat', this.what);
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      vertexShader: G.stampVert, fragmentShader: G.stampFrag, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    mesh.frustumCulled = false;
    this.stamps.add(mesh);
    for (const t of [this.a, this.b]) { gl.setRenderTarget(t); gl.clear(); }

    // Let the dunes slide to rest and gather a first dusting of snow, before anyone looks.
    const { uDt, uFirst } = this.step.u;
    for (let i = 0; i < 160; i++) { uFirst!.value = i % 4 === 0 ? 1 : 0; uDt!.value = 1.4; this.turn(); }
    this.finish();
  }

  private turn(): void {
    this.step.u.uState!.value = this.a.texture;
    this.step.draw(this.gl, this.b);
    [this.a, this.b] = [this.b, this.a];
  }

  private finish(): void {
    this.packing.u.uState!.value = this.a.texture;
    this.packing.draw(this.gl, this.pack);
  }

  update(dt: number, time: number, ears: Ears, flock: Flock): void {
    const at = this.at.array as Float32Array, what = this.what.array as Float32Array;
    flock.worms.forEach((w, k) => {
      const still_ = w.state === 'swallow';
      for (let s = 0; s < STAMPS; s++) {
        const n = Math.round((s / (STAMPS - 1)) * (NODES - 1)), o = (k * STAMPS + s) * 4;
        const x = w.nodes[n * 3]!, y = w.nodes[n * 3 + 1]!, z = w.nodes[n * 3 + 2]!;
        const f = n / (NODES - 1);
        const r = w.r * (f < 0.5 ? 1 : 1 - (f - 0.5) * 1.5);
        const above = y - dune(x, z);
        const cover = -(above + r); // sand over its back
        const near = above > r * 1.3 ? 0 : cover > 0 ? Math.exp((-cover / r) * 1.3) : 1;
        at.set([x, z, r, above], o);
        const tail = !still_ && f > 0.55 ? 1 : 0;
        what.set([near * r * (tail ? 0.35 : 0.95), near * tail * 1.5, near > 0.25 ? near : 0, near * 0.16 * (0.4 + w.level)], o);
      }
    });
    this.at.needsUpdate = this.what.needsUpdate = true;
    const { gl } = this;
    gl.setRenderTarget(this.force);
    gl.clear();
    gl.render(this.stamps, still);

    const u = this.step.u;
    const held = ears.voiced * ears.loud;
    this.tone += (held - this.tone) * (1 - 2 ** (-dt / 0.25));
    if (ears.pitch > 0 && ears.voiced > 0.6) {
      this.mode = MODES[Math.round(Math.min(1, Math.max(0, Math.log2(ears.pitch / 90) / 3.4)) * (MODES.length - 1))]!;
    }
    (u.uMode!.value as THREE.Vector2).set(...this.mode);
    u.uTone!.value = this.tone;
    u.uHeat!.value = ears.energy;
    this.shake += (ears.bass.glow * ears.loud - this.shake) * (1 - 2 ** (-dt / 0.35));
    u.uShake!.value = this.shake;
    u.uTime!.value = time;
    u.uDt!.value = dt;
    u.uFirst!.value = 1;
    this.turn();
    u.uFirst!.value = 0;
    for (let i = 0; i < 3; i++) this.turn();
    this.finish();
  }

  /** After the worms have been drawn from above. */
  light(): void {
    this.seeing.draw(this.gl, this.vis);
  }
}
