// Draws plans straight into a raster, so tests know the true dimensions.
import type { Raster } from './plan'

export class Plan {
  w: number
  h: number
  ink: Uint8Array
  constructor(public metresW: number, public metresH: number, public pxPerM = 25) {
    this.w = Math.round((metresW + 4) * pxPerM); this.h = Math.round((metresH + 4) * pxPerM)
    this.ink = new Uint8Array(this.w * this.h)
  }
  rect(x: number, y: number, w: number, h: number, v = 1) {
    const s = this.pxPerM, o = 2
    for (let b = Math.round((y + o) * s); b < Math.round((y + h + o) * s); b++) for (let a = Math.round((x + o) * s); a < Math.round((x + w + o) * s); a++) this.ink[b * this.w + a] = v
    return this
  }
  outer(t = 0.24) {
    const { metresW: W, metresH: H } = this
    return this.rect(0, 0, W, t).rect(0, H - t, W, t).rect(0, 0, t, H).rect(W - t, 0, t, H)
  }
  /** Horizontal opening of width w starting at x, in a wall whose top is y */
  gapH(x: number, y: number, w: number, t = 0.24) { return this.rect(x, y, w, t, 0) }
  gapV(x: number, y: number, w: number, t = 0.24) { return this.rect(x, y, t, w, 0) }
  windowH(x: number, y: number, w: number, t = 0.24) { return this.gapH(x, y, w, t).rect(x, y + t / 2, w, 0.04) }
  /** Treads run left to right, stacked downwards */
  stair(x: number, y: number, width: number, tread: number, n: number) {
    for (let k = 0; k < n; k++) this.rect(x, y + k * tread, width, 0.04)
    return this
  }
  raster(): Raster { return { w: this.w, h: this.h, ink: this.ink } }
  get mPerPx() { return 1 / this.pxPerM }
}
