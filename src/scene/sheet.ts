import * as THREE from 'three';
import { light } from './materials';
import { PAGE_H, PAGE_W, traceRow, turnAngle } from './pageCurve';

const NX = 48;
const NY = 14;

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
      for (let i = 0; i <= NX; i++) pos.setXYZ(j * (NX + 1) + i, this.row[i * 2], (v - 0.5) * PAGE_H, this.row[i * 2 + 1]);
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
  const geo = new THREE.PlaneGeometry(1, 1, 64, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const row = new Float32Array(65 * 2);
  traceRow(angle, 64, row);
  for (let j = 0; j <= 1; j++)
    for (let i = 0; i <= 64; i++) pos.setXYZ(j * 65 + i, (side === 'L' ? -1 : 1) * row[i * 2], (0.5 - j) * PAGE_H, row[i * 2 + 1] + 0.002);
  if (side === 'L') (material as THREE.ShaderMaterial).side = THREE.BackSide;
  return new THREE.Mesh(geo, material);
}

export const SPREAD_W = PAGE_W * 2;
