import * as THREE from 'three';
import { ribbonMaterial, ribbonShadowMaterial, type BakeSet } from './materials';
import { PAGE_H, PAGE_W, restAngle, traceRow, wave, type Side } from './pageCurve';

/** Where the marker lies: on the open left or right page, or shut among later leaves. */
export interface Marker {
  at: Side | 'tucked';
  /** How far down the final page its text runs, 0 at the head and 1 at the foot. */
  end: number;
  /** Leaves between the open page and the marked one. */
  under: number;
}

export const HALF = 0.062;
const FOOT = -PAGE_H / 2;
const HEAD = PAGE_H / 2;
/** Length that shows above the pages before it goes down into the spine. */
const SEWN = 0.17;
const NC = 8; // strips across the ribbon

const N = 200;
const profile = (side: Side) => {
  const row = new Float32Array((N + 1) * 2);
  traceRow((s) => restAngle(side, s), N, row);
  return row;
};
const rows = { L: profile('L'), R: profile('R') };

/** A point on the resting page: s out from the spine along the paper, y up the page, h clear of it. */
function onPage(side: Side, s: number, y: number, h: number): THREE.Vector3 {
  const u = THREE.MathUtils.clamp(s / PAGE_W, 0, 1);
  const i = Math.min(N - 1, Math.floor(u * N));
  const f = u * N - i;
  const r = rows[side];
  const a = restAngle(side, u * PAGE_W);
  const x = r[i * 2] + (r[i * 2 + 2] - r[i * 2]) * f - h * Math.sin(a);
  const z = r[i * 2 + 1] + (r[i * 2 + 3] - r[i * 2 + 1]) * f + h * Math.cos(a) + wave(side, u, THREE.MathUtils.clamp(y / PAGE_H + 0.5, 0, 1));
  return new THREE.Vector3(side === 'L' ? -x : x, y, z);
}

/**
 * The marker's line on the final page, in (s, y): from the head of the spine down the
 * inner margin, then across the empty foot of the page and off its edge, clear of the words.
 */
export function crossing(end: number): THREE.Vector2[] {
  const room = PAGE_H * (1 - THREE.MathUtils.clamp(end, 0, 0.93)); // blank paper below the text
  const wide = THREE.MathUtils.smoothstep(room, 0.3, 1.9);
  // Leave at one side of the page number or the other.
  let out = 0.52 + 0.95 * wide;
  if (Math.abs(out - 1.02) < 0.2) out = out < 1.02 ? 0.82 : 1.22;
  const margin = 0.125;
  const turn = Math.min(HEAD - 0.12, FOOT + room * 0.92 + 0.32);
  const sweep = new THREE.CubicBezierCurve(
    new THREE.Vector2(margin, turn),
    new THREE.Vector2(margin, Math.min(turn - 0.1, FOOT + room * 0.74)),
    new THREE.Vector2(0.10 + out * 0.38, FOOT + room * 0.40),
    new THREE.Vector2(out, FOOT),
  );
  const down = HEAD + SEWN - turn;
  const n = Math.ceil(down / 0.03);
  const straight = Array.from({ length: n }, (_, i) => {
    const l = (i / n) * down;
    return new THREE.Vector2(margin + 0.012 * Math.sin((l / down) * Math.PI * 2), HEAD + SEWN - l);
  });
  return [...straight, ...sweep.getSpacedPoints(40)];
}

/**
 * The ribbon is laid out flat, as if the page ran on past its foot, and then folded:
 * whatever passes the foot follows a line over the edge, down the ends of the pages,
 * across the cover and out over the stone.
 */
function build(m: Marker, spread: number): THREE.BufferGeometry {
  const side: Side = m.at === 'L' ? 'L' : 'R';
  const tucked = m.at === 'tucked';
  const line = crossing(m.end);
  const exit = line[line.length - 1];
  // Shut in the book, it follows the same line some leaves further down.
  const deep = tucked ? 0.055 + 0.028 * Math.min(m.under, 5) : 0;
  const lip = onPage(side, exit.x, FOOT, 0.006).z;
  const top = lip - deep;
  const side2d: [number, number][] = [
    [FOOT, top], [-1.445, top - 0.010], [-1.480, top - 0.060], [-1.497, (top + 0.1) * 0.55], [-1.522, 0.135],
    [-1.575, 0.082], [-1.66, 0.045], [-1.78, 0.030], [-1.93, 0.034], [-2.08, 0.027], [-2.2, 0.030],
  ];
  const fall = new THREE.CatmullRomCurve3(side2d.map(([y, z]) => new THREE.Vector3(0, y, z)), false, 'centripetal');
  fall.arcLengthDivisions = 400;
  const length = fall.getLength();

  // Past the foot it keeps its heading for a little, then hangs straight and strays.
  const flat = line.slice();
  const last = flat[flat.length - 1].clone();
  let heading = Math.atan2(exit.x - line[line.length - 3].x, line[line.length - 3].y - exit.y);
  const h0 = heading;
  const steps = 96;
  for (let i = 1; i <= steps; i++) {
    const l = (i / steps) * length;
    heading = h0 * Math.exp(-l / 0.17) + 0.13 * Math.sin(l * 4.2) * Math.min(1, l * 2);
    last.x += (Math.sin(heading) * length) / steps;
    last.y -= (Math.cos(heading) * length) / steps;
    flat.push(last.clone());
  }

  const under = spread > 1;
  const place = (s: number, y: number, c: number): THREE.Vector3 => {
    if (y >= FOOT) {
      const p = onPage(side, s, Math.min(y, HEAD), (under ? 0.004 : 0.006 + 0.004 * (1 - c ** 4)) - deep);
      if (y > HEAD) {
        // over the head of the pages and down to where it is sewn in
        const o = y - HEAD;
        p.y += 0.035 * (1 - Math.exp(-o / 0.03)) - (under ? 0.006 : 0);
        p.z -= Math.max(0, o - 0.02) * Math.min(1, (p.z - 0.05) / (SEWN - 0.02));
      }
      return p;
    }
    const o = FOOT - y;
    const edge = onPage(side, s, FOOT, 0.006);
    const q = fall.getPointAt(Math.min(1, o / length));
    // Each thread leaves the page at its own height, then they fall into line.
    const own = (edge.z - lip) * Math.exp(-o / 0.12);
    const ripple = 0.006 * Math.sin(o * 9) * c * Math.min(1, o * 1.5);
    return new THREE.Vector3(edge.x, q.y + (under ? 0.006 : 0), q.z + own + (under ? -0.007 : ripple));
  };

  interface Row { p: THREE.Vector3[]; on: number[]; uv: [number, number][] }
  const across = Array.from({ length: NC + 1 }, (_, i) => (i / NC) * 2 - 1);
  const list: Row[] = flat.map((q, i) => {
    const d = flat[Math.min(flat.length - 1, i + 1)].clone().sub(flat[Math.max(0, i - 1)]).normalize();
    const pts = across.map((c) => [Math.max(0, q.x - d.y * c * HALF * spread), q.y + d.x * c * HALF * spread] as const);
    return {
      p: pts.map(([s, y], k) => place(s, y, across[k])),
      uv: pts.map(([s, y]) => [s / PAGE_W, THREE.MathUtils.clamp(y / PAGE_H + 0.5, 0.004, 0.996)]),
      on: pts.map(([, y]) => (tucked ? 0 : THREE.MathUtils.clamp(1 - Math.max(FOOT - y, y - HEAD) / 0.03, 0, 1))),
    };
  });

  const pos: number[] = [];
  const page: number[] = [];
  const cloth: number[] = [];
  const index: number[] = [];
  let run = 0;
  list.forEach((r, j) => {
    if (j) run += r.p[NC / 2].distanceTo(list[j - 1].p[NC / 2]);
    r.p.forEach((p, i) => {
      pos.push(p.x, p.y, p.z);
      page.push(...r.uv[i], r.on[i]);
      cloth.push(across[i], run);
      if (j && i) {
        const k = j * (NC + 1) + i;
        index.push(k - 1, k, k - NC - 2, k, k - NC - 1, k - NC - 2);
      }
    });
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aPage', new THREE.Float32BufferAttribute(page, 3));
  g.setAttribute('aCloth', new THREE.Float32BufferAttribute(cloth, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  g.userData.length = run;
  return g;
}

interface Laid { group: THREE.Group; key: string; fade: number }

/** The marker sewn into the binding; it is relaid, with a quick dissolve, as the open page changes. */
export class Ribbon {
  readonly object = new THREE.Group();
  private readonly laid: Laid[] = [];

  constructor(private readonly left: BakeSet, private readonly right: BakeSet) {}

  set(m: Marker | null): void {
    const key = m ? `${m.at} ${m.end.toFixed(3)} ${m.at === 'tucked' ? m.under : 0}` : '';
    if ((this.laid.at(-1)?.key ?? '') === key) return;
    const group = new THREE.Group();
    if (m) {
      const name = m.at === 'L' ? 'pageL' : 'pageR';
      const set = m.at === 'L' ? this.left : this.right;
      const cloth = build(m, 1);
      const ribbon = new THREE.Mesh(cloth, ribbonMaterial(name, set, cloth.userData.length));
      const shadow = new THREE.Mesh(build(m, 1.75), ribbonShadowMaterial(cloth.userData.length));
      for (const o of [shadow, ribbon]) o.frustumCulled = false;
      shadow.renderOrder = 0.4;
      ribbon.renderOrder = 0.5;
      group.add(shadow, ribbon);
    }
    this.laid.push({ group, key, fade: this.laid.length ? 0 : 1 });
    this.object.add(group);
    this.apply();
  }

  step(dt: number): void {
    if (this.laid.length < 2) return;
    this.laid.at(-1)!.fade = Math.min(1, this.laid.at(-1)!.fade + dt * 5);
    if (this.laid.at(-1)!.fade === 1) {
      for (const old of this.laid.splice(0, this.laid.length - 1)) {
        this.object.remove(old.group);
        for (const o of old.group.children as THREE.Mesh[]) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      }
    }
    this.apply();
  }

  private apply(): void {
    this.laid.forEach((l, i) => {
      // The old one stays until the new one has formed over it.
      const f = i === this.laid.length - 1 ? Math.min(1, l.fade * 2) : Math.min(1, 2 - 2 * this.laid.at(-1)!.fade);
      for (const o of l.group.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[]) o.material.uniforms.uFade.value = f;
    });
  }
}
