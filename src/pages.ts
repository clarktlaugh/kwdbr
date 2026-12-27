import * as THREE from 'three';
import { PAGE, type Page } from './typeset';

/** Draws typeset pages to textures on demand and keeps only the few near the open spread. */
export class PageTextures {
  private readonly cache = new Map<number, THREE.CanvasTexture>();
  private pages: Page[] = [];
  private width = 1024;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  reset(pages: Page[], cssPxPerUnit: number): void {
    for (const t of this.cache.values()) t.dispose();
    this.cache.clear();
    this.pages = pages;
    const wanted = cssPxPerUnit * PAGE.w * Math.min(devicePixelRatio, 2) * 1.2;
    this.width = Math.round(Math.min(2048, Math.max(1024, wanted)));
  }

  get(i: number): THREE.Texture | null {
    const page = this.pages[i];
    if (!page) return null;
    let t = this.cache.get(i);
    if (!t) {
      const k = this.width / PAGE.w;
      const c = document.createElement('canvas');
      c.width = this.width;
      c.height = Math.round(PAGE.h * k);
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.scale(k, k);
      for (const s of page.glyphs) {
        g.font = s.font;
        g.fillStyle = s.color;
        g.fillText(s.text, s.x, s.y);
      }
      t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      this.renderer.initTexture(t);
      this.cache.set(i, t);
    }
    return t;
  }

  /** Prepare neighbours so a turn never stalls, and drop far pages. */
  settle(i: number): void {
    for (const [k, t] of this.cache)
      if (Math.abs(k - i) > 5) {
        t.dispose();
        this.cache.delete(k);
      }
    for (const k of [i + 1, i + 2, i + 3, i - 1, i - 2]) this.get(k);
  }
}
