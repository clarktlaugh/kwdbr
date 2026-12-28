import * as THREE from 'three';
import { ribbonMaterial, ribbonShadowMaterial, type BakeSet } from './materials';
import { PAGE_H, PAGE_W, restAngle, traceRow, wave } from './pageCurve';

/** Where the marker lies. It is always among the right-hand pages, at the spread where the reading ends. */
export interface Marker {
  /** Its page is the open right-hand one. */
  open: boolean;
  /** How far down the final page the text runs, 0 at the head and 1 at the foot. */
  end: number;
  /** Leaves between the open page and the marked one. */
  under: number;
}

export const HALF = 0.062;
const FOOT = -PAGE_H / 2;
const HEAD = PAGE_H / 2;
/** Length that shows above the pages before it goes down into the spine. */
const SEWN = 0.17;
/** Depth under a single leaf. */
const SHUT_IN = 0.03;
const NC = 8; // strips across the ribbon
const DOWN = 60; // rows along the margin, across the page, and beyond its foot
const SWEEP = 48;
const FALL = 90;
const ROWS = DOWN + SWEEP + 1 + FALL;

const N = 200;
const row = new Float32Array((N + 1) * 2);
traceRow((s) => restAngle('R', s), N, row);

/** A point on the resting right page: s out from the spine along the paper, y up the page, h clear of it. */
function onPage(s: number, y: number, h: number): THREE.Vector3 {
  const u = THREE.MathUtils.clamp(s / PAGE_W, 0, 1);
  const i = Math.min(N - 1, Math.floor(u * N));
  const f = u * N - i;
  const a = restAngle('R', u * PAGE_W);
  const x = row[i * 2] + (row[i * 2 + 2] - row[i * 2]) * f - h * Math.sin(a);
  const z = row[i * 2 + 1] + (row[i * 2 + 3] - row[i * 2 + 1]) * f + h * Math.cos(a) + wave('R', u, THREE.MathUtils.clamp(y / PAGE_H + 0.5, 0, 1));
  return new THREE.Vector3(x, y, z);
}

const blankBelow = (end: number) => PAGE_H * (1 - THREE.MathUtils.clamp(end, 0, 0.93));

/** How far out from the spine it leaves the foot of the page: the more blank paper, the wider it swings. */
export function exitAt(end: number): number {
  const out = 0.16 + 1.29 * THREE.MathUtils.smoothstep(blankBelow(end), 0.15, 2.0);
  // One side of the page number or the other.
  return Math.abs(out - 1.03) < 0.16 ? (out < 1.03 ? 0.87 : 1.19) : out;
}

/**
 * The marker's line on the page, in (s, y): from the head of the spine down the inner
 * margin, across the paper below the last words, and square over the foot of the page.
 */
export function crossing(end: number, out = exitAt(end)): THREE.Vector2[] {
  const room = blankBelow(end);
  const margin = 0.125;
  const turn = Math.min(HEAD - 0.12, FOOT + room * 0.92 + 0.32);
  const sweep = new THREE.CubicBezierCurve(
    new THREE.Vector2(margin, turn),
    new THREE.Vector2(margin, Math.min(turn - 0.1, FOOT + room * 0.60)),
    new THREE.Vector2(out, FOOT + room * 0.44 + 0.04),
    new THREE.Vector2(out, FOOT),
  );
  const down = HEAD + SEWN - turn;
  const straight = Array.from({ length: DOWN }, (_, i) => {
    const l = i / DOWN;
    return new THREE.Vector2(margin + 0.010 * Math.sin(l * Math.PI * 2), HEAD + SEWN - l * down);
  });
  return [...straight, ...sweep.getSpacedPoints(SWEEP)];
}

/** Everything that can change about how it lies; eased from one state to the next. */
interface Lie { end: number; out: number; deep: number; open: boolean }

/**
 * The ribbon is laid out flat, as if the page ran on past its foot, and whatever passes
 * the foot then follows a loose curve over the edge and down to the stone.
 */
function lay(geo: THREE.BufferGeometry, lie: Lie, shadow: boolean): number {
  const line = crossing(lie.end, lie.out);
  const lip = onPage(lie.out, FOOT, 0.006).z;
  const top = lip - lie.deep;
  const fall = new THREE.CatmullRomCurve3(
    // Silk has a little body: it rolls over the edge and lands well clear of the cover.
    ([[-1.33, top + 0.002], [FOOT, top], [-1.465, top - 0.012], [-1.535, top - 0.062], [-1.598, top - 0.160], [-1.652, top * 0.52], [-1.712, top * 0.27], [-1.79, 0.078], [-1.89, 0.036], [-2.02, 0.030], [-2.17, 0.028]] as const)
      .map(([y, z]) => new THREE.Vector3(0, y, z)),
    false,
    'centripetal',
  );
  fall.arcLengthDivisions = 300;
  const total = fall.getLength();
  // Where along that curve the foot of the page comes.
  const lead = fall.getPoint(0).distanceTo(fall.getPoint(0.1));
  const length = total - lead;

  const last = line[line.length - 1].clone();
  for (let i = 1; i <= FALL; i++) {
    const l = (i / FALL) * length;
    // It wanders a little once it is free, and settles to one side on the stone.
    const heading = 0.30 * THREE.MathUtils.smoothstep(l, 0.05, 0.75) - 0.55 * THREE.MathUtils.smoothstep(l, 0.6, length);
    last.x += (Math.sin(heading) * length) / FALL;
    last.y -= (Math.cos(heading) * length) / FALL;
    line.push(last.clone());
  }

  const spread = shadow ? 1.75 : 1;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const page = geo.attributes.aPage as THREE.BufferAttribute;
  const cloth = geo.attributes.aCloth as THREE.BufferAttribute;
  const mid = new THREE.Vector3();
  const before = new THREE.Vector3();
  const d = new THREE.Vector2();
  let run = 0;
  for (let j = 0; j < ROWS; j++) {
    const q = line[j];
    d.copy(line[Math.min(ROWS - 1, j + 1)]).sub(line[Math.max(0, j - 1)]).normalize();
    for (let i = 0; i <= NC; i++) {
      const c = (i / NC) * 2 - 1;
      const s = Math.max(0, q.x - d.y * c * HALF * spread);
      const y = q.y + d.x * c * HALF * spread;
      const past = Math.max(FOOT - y, y - HEAD, 0);
      let p: THREE.Vector3;
      let lift = 0; // height above whatever it shades
      if (y >= FOOT) {
        // On the open page only its last inch still dips to where it was shut in.
        // Under a leaf it is out of sight at once; only the end that hangs out sinks into place.
        const deep = lie.open ? lie.deep * (1 - THREE.MathUtils.smoothstep(y - FOOT, 0, 0.15)) : Math.max(lie.deep, SHUT_IN);
        p = onPage(s, Math.min(y, HEAD), (shadow ? 0.004 : 0.006 + 0.004 * (1 - c ** 4)) - deep);
        if (y > HEAD) {
          // over the head of the pages and down to where it is sewn in
          p.y += 0.035 * (1 - Math.exp(-past / 0.03)) - (shadow ? 0.006 : 0);
          p.z -= Math.max(0, past - 0.02) * Math.min(1, (p.z - 0.05) / (SEWN - 0.02));
        }
      } else {
        const edge = onPage(s, FOOT, 0.006);
        const f = fall.getPointAt(Math.min(1, (lead + past) / total));
        // Each thread leaves the page at its own height, then they fall into line.
        const own = (edge.z - lip) * Math.exp(-past / 0.2);
        const curl = 0.010 * c * Math.sin(past * 5.5) * Math.min(1, past * 2) + 0.004 * (1 - c * c);
        p = new THREE.Vector3(edge.x, f.y, f.z + own + curl);
        if (shadow) {
          // Its shade falls on the cover, then on the stone.
          const ground = f.y > -1.555 ? 0.066 : f.y > -1.60 ? THREE.MathUtils.mapLinear(f.y, -1.555, -1.60, 0.066, 0.020) : 0.020;
          lift = Math.max(0, p.z - ground - 0.012);
          p.z = ground;
        }
      }
      const k = j * (NC + 1) + i;
      pos.setXYZ(k, p.x, p.y, p.z);
      page.setXYZ(k, s / PAGE_W, THREE.MathUtils.clamp(y / PAGE_H + 0.5, 0.004, 0.996), shadow ? lift : THREE.MathUtils.clamp(1 - past / 0.03, 0, 1));
      if (i === NC / 2) mid.copy(p);
    }
    if (j) run += mid.distanceTo(before);
    before.copy(mid);
    for (let i = 0; i <= NC; i++) cloth.setXY(j * (NC + 1) + i, (i / NC) * 2 - 1, run);
  }
  pos.needsUpdate = page.needsUpdate = cloth.needsUpdate = true;
  geo.computeVertexNormals();
  return run;
}

function strip(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const n = ROWS * (NC + 1);
  for (const [name, size] of [['position', 3], ['aPage', 3], ['aCloth', 2]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size));
  const index: number[] = [];
  for (let j = 1; j < ROWS; j++)
    for (let i = 1; i <= NC; i++) {
      const k = j * (NC + 1) + i;
      index.push(k - 1, k, k - NC - 2, k, k - NC - 1, k - NC - 2);
    }
  g.setIndex(index);
  return g;
}

/**
 * The marker sewn into the binding. There is only ever the one: a turning leaf uncovers or
 * covers it, and when the text is reset it slides to its new place.
 */
export class Ribbon {
  readonly object = new THREE.Group();
  private readonly cloth: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly shade: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private now: Lie | null = null;
  private goal!: Lie;
  /** How much of the page's length it has been drawn down, when it moves without a leaf turning. */
  private drawn = 1;

  constructor(right: BakeSet) {
    this.cloth = new THREE.Mesh(strip(), ribbonMaterial('pageR', right));
    this.shade = new THREE.Mesh(strip(), ribbonShadowMaterial());
    for (const o of [this.shade, this.cloth]) o.frustumCulled = false;
    this.shade.renderOrder = 0.4;
    this.cloth.renderOrder = 0.5;
    this.object.add(this.shade, this.cloth);
  }

  /** glide: the pages were reset under it, so no leaf hides the change. */
  set(m: Marker, glide: boolean): void {
    this.goal = { end: m.end, out: exitAt(m.end), deep: m.open ? 0 : SHUT_IN + 0.009 * Math.min(m.under, 12), open: m.open };
    if (!this.now) {
      this.now = { ...this.goal };
      this.apply();
    } else if (!glide) {
      this.now.open = m.open;
      this.drawn = 1;
      this.apply();
    } else if (m.open && !this.now.open) {
      this.now.open = true;
      this.drawn = 0;
      this.apply();
    }
  }

  step(dt: number, still: boolean): void {
    const { now, goal } = this;
    if (!now) return;
    const k = still ? 1 : 1 - Math.exp(-dt * 7);
    let moving = false;
    for (const p of ['end', 'out', 'deep'] as const) {
      const gap = goal[p] - now[p];
      if (!gap) continue;
      now[p] = Math.abs(gap) < 0.0004 ? goal[p] : now[p] + gap * k;
      moving = true;
    }
    const drawn = goal.open ? 1 : now.open ? 0 : 1;
    if (this.drawn !== drawn) {
      const step = still ? 1 : dt * 2.2;
      this.drawn = drawn > this.drawn ? Math.min(1, this.drawn + step) : Math.max(0, this.drawn - step);
      moving = true;
    }
    if (now.open && !goal.open && this.drawn === 0) {
      now.open = false;
      this.drawn = 1;
      moving = true;
    }
    if (moving) this.apply();
  }

  private apply(): void {
    const lie = this.now!;
    const length = lay(this.cloth.geometry, lie, false);
    lay(this.shade.geometry, lie, true);
    this.cloth.material.uniforms.uTuck.value = lie.open ? 0 : Math.min(1, lie.deep / SHUT_IN);
    for (const o of [this.cloth, this.shade]) {
      o.material.uniforms.uLength.value = length;
      o.material.uniforms.uDrawn.value = this.drawn;
    }
  }
}
