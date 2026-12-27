import * as THREE from 'three';
import { light } from './materials';
import { PAGE_H, PAGE_W, traceRow, turnAngle, wave } from './pageCurve';

const NX = 48;
const NY = 24;

/** One leaf of the book, bent afresh every frame while it turns. */
export class Sheet {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly row = new Float32Array((NX + 1) * 2);

  constructor(material: THREE.ShaderMaterial) {
    const geo = new THREE.PlaneGeometry(1, 1, NX, NY);
    // PlaneGeometry's rows run from v = 1 down to v = 0; u runs from the spine outwards.
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  pose(t: number): void {
    const pos = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const lift = 0.006 + 0.01 * Math.sin(Math.PI * t);
    for (let j = 0; j <= NY; j++) {
      const v = 1 - j / NY;
      traceRow((s) => turnAngle(t, s, v), NX, this.row, lift);
      for (let i = 0; i <= NX; i++) {
        const u = i / NX;
        // Cockling belongs to the paper, so it rides along the bend and settles into each resting shape.
        const n = wave('R', u, v) * (1 - t) - wave('L', u, v) * t;
        const a = turnAngle(t, u * PAGE_W, v);
        pos.setXYZ(j * (NX + 1) + i, this.row[i * 2] - n * Math.sin(a), (v - 0.5) * PAGE_H, this.row[i * 2 + 1] + n * Math.cos(a));
      }
    }
    pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    this.mesh.material.uniforms.uT.value = t;

    traceRow((s) => turnAngle(t, s, 0.5), 8, this.row, lift);
    light.uSheet.value.forEach((p, i) => p.set(this.row[i * 2], this.row[i * 2 + 1]));
    light.uSheetOn.value = Math.min(1, Math.min(t, 1 - t) * 9);
  }

  show(on: boolean): void {
    this.mesh.visible = on;
    if (!on) light.uSheetOn.value = 0;
  }
}

export function restingPage(side: 'L' | 'R', angle: (s: number) => number, material: THREE.Material): THREE.Mesh {
  const [nx, ny] = [64, 40];
  const geo = new THREE.PlaneGeometry(1, 1, nx, ny);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const row = new Float32Array((nx + 1) * 2);
  traceRow(angle, nx, row);
  for (let j = 0; j <= ny; j++) {
    const v = 1 - j / ny;
    for (let i = 0; i <= nx; i++) {
      const x = (side === 'L' ? -1 : 1) * row[i * 2];
      pos.setXYZ(j * (nx + 1) + i, x, (v - 0.5) * PAGE_H, row[i * 2 + 1] + wave(side, i / nx, v) + 0.002);
    }
  }
  if (side === 'L') (material as THREE.ShaderMaterial).side = THREE.BackSide;
  return new THREE.Mesh(geo, material);
}

export const SPREAD_W = PAGE_W * 2;
