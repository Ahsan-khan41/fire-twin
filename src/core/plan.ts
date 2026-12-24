// Reads a raster floor plan: which pixels are wall, and where the drawing's thin lines are.

import { hollowWalls } from './hollow'

export interface Raster {
  w: number
  h: number
  /** 1 = any ink on the drawing (walls, door swings, window lines, stairs, text) */
  ink: Uint8Array
  /**
   * The same with faint lines included, which small or blurry images need for thin wall lines.
   * 2 = coloured, in a drawing that is mostly black: stairs, windows and furniture rather than walls.
   */
  faint?: Uint8Array
}

export function rasterFromRGBA(data: Uint8ClampedArray | Uint8Array, w: number, h: number): Raster {
  const lum = new Uint8Array(w * h)
  const hist = new Uint32Array(256)
  for (let i = 0; i < w * h; i++) {
    const a = data[i * 4 + 3] / 255
    const l = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) * a + 255 * (1 - a)
    lum[i] = l
    hist[lum[i]]++
  }
  // CAD exports are sometimes light-on-dark. Drawings are mostly background, so invert those.
  let dark = 0
  for (let v = 0; v < 128; v++) dark += hist[v]
  const invert = dark > (w * h) / 2
  const threshold = Math.min(170, Math.max(90, otsu(hist, w * h)))
  const ink = new Uint8Array(w * h)
  for (let i = 0; i < ink.length; i++) ink[i] = (invert ? 255 - lum[i] < 255 - threshold : lum[i] < threshold) ? 1 : 0
  const faint = new Uint8Array(w * h)
  for (let i = 0; i < faint.length; i++) faint[i] = ink[i] || (invert ? lum[i] > 40 : lum[i] < 215) ? 1 : 0
  let all = 0, tinted = 0
  const tint = (i: number) => { const p = data.subarray(i * 4, i * 4 + 3); return Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]) > 45 }
  for (let i = 0; i < faint.length; i++) if (faint[i]) { all++; if (tint(i)) tinted++ }
  if (tinted < all * 0.4) for (let i = 0; i < faint.length; i++) if (faint[i] && tint(i)) faint[i] = 2
  return { w, h, ink, faint }
}

function otsu(hist: Uint32Array, total: number): number {
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]
  let sumB = 0, wB = 0, best = 0, at = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (!wB || wB === total) continue
    sumB += t * hist[t]
    const d = sumB / wB - (sum - sumB) / (total - wB)
    const v = wB * (total - wB) * d * d
    if (v > best) { best = v; at = t }
  }
  return at + 1
}

/** Square-window sum via integral image; the basis for fast morphology. */
function boxCount(m: Uint8Array, w: number, h: number, lo: number, hi: number): Int32Array {
  const I = new Int32Array((w + 1) * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      row += m[y * w + x]
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row
    }
  }
  const out = new Int32Array(w * h)
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - lo), y1 = Math.min(h, y + hi + 1)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - lo), x1 = Math.min(w, x + hi + 1)
      out[y * w + x] = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]
    }
  }
  return out
}

/** Keeps only ink at least `minThick` pixels thick in both directions, which removes thin lines and text. */
export function extractWalls(r: Raster, minThick: number): Uint8Array {
  const { w, h } = r
  const lo = Math.floor((minThick - 1) / 2), hi = minThick - 1 - lo
  let mask = r.ink
  if (minThick > 1) {
    const c = boxCount(r.ink, w, h, lo, hi)
    const eroded = new Uint8Array(w * h)
    for (let i = 0; i < eroded.length; i++) eroded[i] = c[i] === minThick * minThick ? 1 : 0
    const d = boxCount(eroded, w, h, hi, lo)
    mask = new Uint8Array(w * h)
    for (let i = 0; i < mask.length; i++) mask[i] = d[i] > 0 ? 1 : 0
  }
  return dropSmall(mask, w, h, Math.max(w, h) * 0.03)
}

/** Removes blobs whose longest side is under `minSpan` pixels, such as bold letters. */
function dropSmall(m: Uint8Array, w: number, h: number, minSpan: number): Uint8Array {
  const out = new Uint8Array(m)
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue
    const blob: number[] = []
    let x0 = w, x1 = 0, y0 = h, y1 = 0
    stack.push(s); seen[s] = 1
    while (stack.length) {
      const i = stack.pop()!
      blob.push(i)
      const x = i % w, y = (i / w) | 0
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      if (x > 0 && m[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1) }
      if (x < w - 1 && m[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1) }
      if (y > 0 && m[i - w] && !seen[i - w]) { seen[i - w] = 1; stack.push(i - w) }
      if (y < h - 1 && m[i + w] && !seen[i + w]) { seen[i + w] = 1; stack.push(i + w) }
    }
    if (Math.max(x1 - x0, y1 - y0) < minSpan) for (const i of blob) out[i] = 0
  }
  return out
}

/** Thickness setting that means "walls are drawn as two thin lines" */
export const HOLLOW = 0

/** Finds the walls: thick solid lines, or pairs of thin ones when `thick` is HOLLOW. */
export const readWalls = (r: Raster, thick: number) => (thick === HOLLOW ? hollowWalls(r) : extractWalls(r, thick))

/** Works out how the walls are drawn. */
export function guessWalls(r: Raster): number {
  const count = (m: Uint8Array) => m.reduce((a, b) => a + b, 0)
  const t = guessWallThickness(r), ink = count(r.ink)
  if (count(extractWalls(r, Math.max(3, t))) >= ink * 0.3) return t
  return count(hollowWalls(r)) >= ink * 0.3 ? HOLLOW : t
}

/** Picks the thickness filter: the largest one that still keeps most of the heavy linework. */
export function guessWallThickness(r: Raster): number {
  // Ink surviving at each thickness. Thin linework vanishes first, leaving a plateau for the walls.
  const kept: number[] = []
  for (let t = 1; t <= 16; t++) {
    let n = 0
    const m = extractWalls(r, t)
    for (let i = 0; i < m.length; i++) n += m[i]
    kept.push(n)
  }
  let best = 1, score = -Infinity
  for (let t = 3; t <= 14; t++) {
    const now = kept[t - 1], next = kept[t]
    if (now < kept[0] * 0.15) break
    const s = next / Math.max(1, now) - Math.abs(t - 4) * 0.004
    if (s > score) { score = s; best = t }
  }
  return best
}

export function bounds(m: Uint8Array, w: number, h: number) {
  let x0 = w, x1 = -1, y0 = h, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}
