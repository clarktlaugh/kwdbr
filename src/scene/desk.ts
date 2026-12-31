import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { daylightAt } from './daylight';
import { bakedMaterial, CANDLE, flameMaterial, glowMaterial, light, pageMaterial, PASSES, sheetMaterial, skyMaterial, type BakeSet } from './materials';
import { restAngle, traceRow } from './pageCurve';
import { PAGE, type Frame } from '../typeset';
import { Ribbon, type Marker } from './ribbon';
import { restingPage, Sheet } from './sheet';

const FOV = 33;
const TAN = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
/** The part of the left-hand page with no edge or fold in it, in page units. */
const CLEAR = { x: 105, y: 50, w: 690, h: 1300 };
/** The resting left-hand page from spine to edge, as distance and height at each 1/200 of its width. */
const RISE = new Float32Array(201 * 2);
traceRow((s) => restAngle('L', s), 200, RISE);
const ease = (t: number) => t * t * t * (t * (6 * t - 15) + 10);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

interface Pose { pos: THREE.Vector3; at: THREE.Vector3; fov: number }

/** The room: baked scenery, live pages, flame and camera. */
export class Desk {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  /** Art axes (z up) to three's axes. */
  private readonly world = new THREE.Group();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 80);
  private readonly loader = new THREE.TextureLoader();
  private pageL!: THREE.ShaderMaterial;
  private pageR!: THREE.ShaderMaterial;
  private sheet!: Sheet;
  private ribbon!: Ribbon;
  private flame!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private glow!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private blank: THREE.Texture;
  private readonly sky = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 5.2), skyMaterial());
  private brightness = 0;
  private hourChecked = 0;
  /** The clock behind the window; replaced when previewing another hour. */
  clock = () => new Date();

  /** 0 at the desk, 1 leaning over the page. */
  zoom = 0;
  zoomTarget = 0;
  private pointer = new THREE.Vector2();
  private look = new THREE.Vector2();
  private turning: { from: number; to: number; at: number; ms: number; done: () => void } | null = null;
  /** How far the words now on the pages have come through. */
  private shown = 1;
  private last = 0;
  private time = 0;
  private lean = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.setClearColor(0x050302);
    this.world.rotation.x = -Math.PI / 2;
    this.scene.add(this.world);
    this.blank = this.finish(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1));
  }

  private finish(t: THREE.Texture): THREE.Texture {
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    t.needsUpdate = true;
    return t;
  }

  private async texture(name: string, colorSpace: THREE.ColorSpace = THREE.NoColorSpace, flipY = false): Promise<THREE.Texture> {
    const t = await this.loader.loadAsync(`${import.meta.env.BASE_URL}scene/${name}.webp`);
    t.flipY = flipY;
    t.colorSpace = colorSpace;
    return this.finish(t);
  }

  private async bake(name: string, flipY = false): Promise<BakeSet> {
    const all = await Promise.all(PASSES.map(async (p) => [p, await this.texture(`${name}_${p}`, THREE.NoColorSpace, flipY)] as const));
    return Object.fromEntries(all) as BakeSet;
  }

  async load(): Promise<void> {
    const names = ['table', 'wall', 'window', 'bars', 'candle', 'dish', 'cover', 'boards', 'block', 'leaves'];
    // glTF flips V, so scenery textures stay unflipped; the pages are built here with V up.
    const [gltf, paperL, paperR, L, R, ...sets] = await Promise.all([
      new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}scene/desk.glb`),
      this.texture('paperL', THREE.SRGBColorSpace, true),
      this.texture('paperR', THREE.SRGBColorSpace, true),
      this.bake('pageL', true),
      this.bake('pageR', true),
      ...names.map((n) => this.bake(n)),
    ]);
    names.forEach((n, i) => {
      const o = gltf.scene.getObjectByName(n) as THREE.Mesh;
      o.material = bakedMaterial(n, sets[i]);
    });
    this.scene.add(gltf.scene);

    // The view outside; art/scene.py puts the opening at x 2.55, from 0.62 to 5.15 high.
    this.sky.position.set(2.55, 3.055, -5.36);
    this.scene.add(this.sky);
    this.setHour();

    this.pageL = pageMaterial('pageL', L, paperL, this.blank);
    this.pageR = pageMaterial('pageR', R, paperR, this.blank);
    this.world.add(restingPage('L', (s) => restAngle('L', s), this.pageL), restingPage('R', (s) => restAngle('R', s), this.pageR));
    this.sheet = new Sheet(sheetMaterial(R, L, paperR, paperL, this.blank));
    this.world.add(this.sheet.mesh);
    this.ribbon = new Ribbon(R);
    this.world.add(this.ribbon.object);

    const wick = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0, 0, -0.44], [0.005, 0, -0.3], [0.02, 0, -0.22], [0.045, -0.01, -0.17]].map((p) => new THREE.Vector3(...p))), 12, 0.014, 8),
      new THREE.MeshBasicMaterial({ color: 0x0c0604 }),
    );
    wick.position.copy(CANDLE);
    this.world.add(wick);

    // Flame and glow live in three's axes so they can turn towards the camera.
    const at = new THREE.Vector3(CANDLE.x + 0.02, CANDLE.z, -CANDLE.y);
    this.flame = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 0.74).translate(0, 0.37, 0), flameMaterial());
    this.flame.position.copy(at).y -= 0.30;
    this.glow = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 6.5), glowMaterial());
    this.glow.position.copy(at).y += 0.02;
    this.flame.renderOrder = 2;
    this.glow.renderOrder = 3;
    this.scene.add(this.flame, this.glow);

    addEventListener('pointermove', (e) => this.pointer.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1));
    new ResizeObserver(() => this.resize()).observe(this.canvas);
    this.resize();
    this.renderer.setAnimationLoop((t) => this.draw(t));
  }

  /** Two pages when the window is wide enough to read both. */
  get single(): boolean {
    return this.canvas.clientWidth / this.canvas.clientHeight < 1.05;
  }

  /**
   * One page at a time, the paper fills the window: the part that shows, in page units.
   * It keeps to the flat of the leaf, away from the spine and the torn edges.
   */
  private get crop(): { x: number; y: number; w: number; h: number; perPx: number } {
    const { clientWidth: W, clientHeight: H } = this.canvas;
    const perPx = Math.min(CLEAR.w / W, CLEAR.h / H);
    const w = W * perPx;
    const h = H * perPx;
    return { x: CLEAR.x, y: CLEAR.y + (CLEAR.h - h) / 2, w, h, perPx };
  }

  /** Where the words go on that part: clear of the sides and of the toolbar. */
  get frame(): Frame {
    const { x, y, w, h, perPx } = this.crop;
    const side = Math.max(22, (this.canvas.clientWidth - 620) / 2) * perPx;
    return { left: x + side, right: x + w - side, top: y + Math.max(62 * perPx, 84), bottom: y + h - 78 * perPx };
  }

  private readingPose(): Pose {
    if (this.single) {
      const { x, y, w, h } = this.crop;
      const i = 2 * Math.round((PAGE.w - x - w / 2) / 5);
      const at = new THREE.Vector3(-RISE[i], RISE[i + 1], (y + h / 2 - PAGE.h / 2) / 500);
      // Looking straight down; the hair's breadth keeps "up" defined.
      return { pos: at.clone().add(new THREE.Vector3(0, h / 500 / (2 * TAN), 0.001)), at, fov: FOV };
    }
    const aspect = this.camera.aspect;
    const w = 4.12;
    const h = 3.12;
    // Keep the foot of the page clear of the toolbar.
    const barShare = 64 / this.canvas.clientHeight;
    const d = Math.max(h / (1 - barShare) / (2 * TAN), w / (2 * TAN * aspect));
    const visible = 2 * TAN * d;
    const y = -(visible * barShare) / 2;
    const tilt = 0.10;
    const top = 0.6;
    return { pos: new THREE.Vector3(0, top + d * Math.cos(tilt), -y + d * Math.sin(tilt)), at: new THREE.Vector3(0, top, -y), fov: FOV };
  }

  private deskPose(): Pose {
    const a = this.camera.aspect;
    const wide = { pos: new THREE.Vector3(0, 4.75, 8.3), at: new THREE.Vector3(0, 1.14, -0.4), fov: FOV };
    if (a >= 1.5) return wide;
    // Narrow windows: rise, step back and centre on candle and book together.
    const k = THREE.MathUtils.clamp((1.5 - a) / 1.0, 0, 1);
    const fov = FOV + 13 * k;
    const at = new THREE.Vector3(-0.42 * k, 1.14 - 0.64 * k, -0.4 + 0.45 * k);
    const pitch = THREE.MathUtils.degToRad(22.5 + 17.8 * k);
    const half = 3.35 - 0.15 * k;
    const d = Math.max(9.5, half / (Math.tan(THREE.MathUtils.degToRad(fov / 2)) * a) + 0.7);
    return { pos: new THREE.Vector3(at.x, at.y + d * Math.sin(pitch), at.z + d * Math.cos(pitch)), at, fov };
  }

  /** CSS pixels per page unit (1/1000 of the page width) at reading distance. */
  get pxPerUnit(): number {
    if (this.single) return 1 / this.crop.perPx;
    const p = this.readingPose();
    const d = p.pos.distanceTo(p.at);
    return this.canvas.clientHeight / (2 * TAN * d) / 500;
  }

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Match the window, and the light it sheds, to the time of day. */
  private setHour(): void {
    const d = daylightAt(this.clock());
    // Strengths balance the bakes against the candle: it leads at night, the window by day.
    light.uSky.value.copy(d.sky).multiplyScalar(1.15);
    light.uSun.value.copy(d.sun).multiplyScalar(4.5);
    this.brightness = Math.min(1, d.sky.g + 0.3 * d.sun.r);
    light.uAmbient.value = 0.8 + 0.35 * this.brightness;
    const u = this.sky.material.uniforms;
    u.uZenith.value.copy(d.zenith);
    u.uHorizon.value.copy(d.horizon);
    u.uAltitude.value = d.altitude;
    u.uWest.value = Math.min(1, d.sun.r * 4 + (d.sun.r > 0 ? 0.2 : 0));
    u.uNight.value = d.night;
  }

  // ------------------------------------------------------------- pages
  /** glide: the text was reset, rather than a leaf turned. fade: the words change in place. */
  setPages(left: THREE.Texture | null, right: THREE.Texture | null, marker: Marker | null, glide: boolean, fade = false): void {
    this.ribbon.object.visible = marker !== null;
    if (marker) this.ribbon.set(marker, glide);
    this.shown = fade && !reduced.matches ? 0 : 1;
    for (const { uniforms: u } of [this.pageL, this.pageR]) {
      u.tBefore.value = this.shown < 1 ? u.tText.value : this.blank;
      u.uShown.value = this.shown;
    }
    this.pageL.uniforms.tText.value = this.pageR.uniforms.tFacing.value = left ?? this.blank;
    this.pageR.uniforms.tText.value = this.pageL.uniforms.tFacing.value = right ?? this.blank;
  }

  /** Lays the loose leaf over the book, ready to be moved with poseSheet or releaseSheet. */
  lift(front: THREE.Texture | null, back: THREE.Texture | null, t: number): void {
    this.sheet.mesh.material.uniforms.tFront.value = front ?? this.blank;
    this.sheet.mesh.material.uniforms.tBack.value = back ?? this.blank;
    this.sheet.pose(t);
    this.sheet.show(true);
  }

  poseSheet(t: number): void {
    this.sheet.pose(t);
  }

  releaseSheet(from: number, to: number, done: () => void): void {
    const ms = reduced.matches ? 1 : 350 + 850 * Math.abs(to - from);
    this.turning = { from, to, at: performance.now(), ms, done };
  }

  // ------------------------------------------------------------- frame
  private draw(now: number): void {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    // Kept small for the flame: shaders lose the fractions of large numbers, and the app may run for months.
    this.time = (this.time + dt) % 3600;

    const follow = (rate: number) => (reduced.matches ? 1 : 1 - Math.exp(-dt * rate));
    this.zoom += (this.zoomTarget - this.zoom) * follow(3.2);
    if (Math.abs(this.zoomTarget - this.zoom) < 0.0004) this.zoom = this.zoomTarget;
    this.look.lerp(this.pointer, follow(2));

    if (this.turning) {
      const { from, to, at, ms, done } = this.turning;
      const k = Math.min(1, Math.max(0, (performance.now() - at) / ms));
      this.sheet.pose(from + (to - from) * (k * k * (3 - 2 * k)));
      if (k === 1) {
        this.turning = null;
        this.sheet.show(false);
        done();
      }
    }

    if (this.shown < 1) {
      this.shown = Math.min(1, this.shown + dt / 0.22);
      this.pageL.uniforms.uShown.value = this.pageR.uniforms.uShown.value = this.shown;
      if (this.shown === 1) this.pageL.uniforms.tBefore.value = this.pageR.uniforms.tBefore.value = this.blank; // the old page may go now
    }
    this.ribbon.step(dt, reduced.matches);
    this.flicker();
    if (now - this.hourChecked > 5000) {
      this.hourChecked = now;
      this.setHour();
    }
    this.sky.material.uniforms.uTime.value = now / 1000; // slow enough not to mind, and clouds must not jump
    const a = this.deskPose();
    const b = this.readingPose();
    const z = ease(THREE.MathUtils.clamp(this.zoom, 0, 1));
    this.camera.position.lerpVectors(a.pos, b.pos, z);
    const at = a.at.lerp(b.at, z);
    this.camera.fov = THREE.MathUtils.lerp(a.fov, b.fov, z);
    // The view leans a little towards the mouse, but not after a finger.
    if (!reduced.matches && !this.single) {
      const sway = 1 - z * 0.9;
      this.camera.position.x += this.look.x * 0.22 * sway;
      this.camera.position.y -= this.look.y * 0.12 * sway;
    }
    this.camera.lookAt(at);
    this.camera.updateProjectionMatrix();
    // Eyes adjust when you lean in to read.
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(1.0 - 0.22 * this.brightness, 2.1 - 0.95 * this.brightness, z);

    const yaw = Math.atan2(this.camera.position.x - this.flame.position.x, this.camera.position.z - this.flame.position.z);
    this.flame.rotation.y = yaw;
    this.glow.quaternion.copy(this.camera.quaternion);
    this.glow.material.uniforms.uFade.value = 1 - 0.75 * z;
    this.renderer.render(this.scene, this.camera);
  }

  private flicker(): void {
    const t = this.time;
    if (reduced.matches) {
      light.uCandle.value = 1;
      light.uSway.value = 0.4;
      return;
    }
    // Incommensurate waves: calm most of the time, with an occasional gutter.
    const breath = 0.035 * Math.sin(t * 1.7) + 0.03 * Math.sin(t * 2.9 + 1.3);
    const quiver = 0.022 * Math.sin(t * 11.3) * Math.sin(t * 1.1) + 0.016 * Math.sin(t * 17.9 + Math.sin(t * 3.1) * 2);
    const gust = Math.max(0, Math.sin(t * 0.37) * Math.sin(t * 0.91 + 2) - 0.55) * 1.9;
    // Hold the light steadier while reading.
    const calm = 1 - 0.55 * this.zoom;
    light.uCandle.value = 1 + calm * (breath + quiver - gust * (0.10 + 0.09 * Math.sin(t * 13)));
    this.lean = 0.28 * Math.sin(t * 1.3) * Math.sin(t * 0.7 + 1) + 0.10 * Math.sin(t * 4.7) + gust * 0.5 * Math.sin(t * 9);
    light.uSway.value = THREE.MathUtils.clamp(0.45 + this.lean * 1.1 * calm, 0, 1);
    light.uSeed.value = (t * 60) % 97;
    this.flame.material.uniforms.uTime.value = t;
    this.flame.material.uniforms.uLean.value = this.lean;
  }
}
