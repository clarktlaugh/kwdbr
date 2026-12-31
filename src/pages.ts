import * as THREE from 'three';
import { PAGE, type Page } from './typeset';

/**
 * Draws typeset pages to textures on demand. There are never more than `most` of them: the one longest out of use is
 * painted over for the next page. Phones close a page that takes too much memory, and are slow to free old canvases.
 */
export class PageTextures {
  /** Longest out of use first. */
  private readonly cache = new Map<number, THREE.CanvasTexture>();
  private pages: Page[] = [];
  private width = 1024;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly most: number,
  ) {}

  reset(pages: Page[], cssPxPerUnit: number): void {
    for (const t of this.cache.values()) {
      t.dispose();
      t.image.width = t.image.height = 0; // gives the memory back at once; Safari is slow to do it by itself
    }
    this.cache.clear();
    this.pages = pages;
    const wanted = cssPxPerUnit * PAGE.w * Math.min(devicePixelRatio, 2) * 1.2;
    this.width = Math.round(Math.min(2048, Math.max(1024, wanted)));
  }

  get(i: number): THREE.Texture | null {
    const page = this.pages[i];
    if (!page) return null;
    let t = this.cache.get(i);
    if (t) this.cache.delete(i);
    else {
      t = this.cache.size < this.most ? this.blank() : this.oldest();
      this.paint(page, t);
    }
    this.cache.set(i, t);
    return t;
  }

  private blank(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = this.width;
    c.height = Math.round((PAGE.h * this.width) / PAGE.w);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return t;
  }

  private oldest(): THREE.CanvasTexture {
    const [k, t] = this.cache.entries().next().value!;
    this.cache.delete(k);
    return t;
  }

  private paint(page: Page, t: THREE.CanvasTexture): void {
    const c = t.image as HTMLCanvasElement;
    const k = c.width / PAGE.w;
    const g = c.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.scale(k, k);
    for (const s of page.glyphs) {
      g.font = s.font;
      g.fillStyle = s.color;
      g.fillText(s.text, s.x, s.y);
    }
    t.needsUpdate = true;
    this.renderer.initTexture(t);
  }

  /** Prepares these pages, so a turn never stalls. With those on show, there must be room for them all. */
  prepare(pages: number[]): void {
    for (const k of pages) this.get(k);
  }
}
