// Reads plans whose walls are drawn as two thin lines with an empty middle, which is how most CAD house plans look.
import type { Raster } from './plan'

interface Seg { a: number; b0: number; b1: number }

/** Straight ink strokes at least `min` long. `a` is the row (or column) and b0..b1 the extent along it. Dashed lines are left out. */
function strokes(ink: Uint8Array, w: number, h: number, horizontal: boolean, min: number): Seg[] {
  const A = horizontal ? h : w, B = horizontal ? w : h
  const out: Seg[] = []
  for (let a = 0; a < A; a++) {
    const row: Seg[] = []
    let s = -1
    for (let b = 0; b <= B; b++) {
      const on = b < B && ink[horizontal ? a * w + b : b * w + a] === 1
      if (on && s < 0) s = b
      if (!on && s >= 0) { if (b - s >= 3) row.push({ a, b0: s, b1: b }); s = -1 }
    }
    // Three or more short strokes in a line with short gaps are dashes.
    let k = 0
    while (k < row.length) {
      let e = k
      const len = (q: Seg) => q.b1 - q.b0
      while (e + 1 < row.length && row[e + 1].b0 - row[e].b1 <= min * 0.7 && Math.max(len(row[e]), len(row[e + 1])) < min * 2) e++
      if (e - k < 2) for (let q = k; q <= e; q++) if (len(row[q]) >= min) out.push(row[q])
      k = e + 1
    }
  }
  return out
}

/** Gaps between neighbouring parallel strokes, per position along them: [a0, a1, b] */
function gaps(mask: Uint8Array, w: number, h: number, horizontal: boolean, max: number, visit: (line: number[], b: number) => void) {
  const A = horizontal ? h : w, B = horizontal ? w : h
  for (let b = 0; b < B; b++) {
    let run: number[] = [], last = -1e9
    for (let a = 0; a < A; a++) {
      if (!mask[horizontal ? a * w + b : b * w + a]) continue
      if (a - last > max) { if (run.length) visit(run, b); run = [] }
      run.push(a); last = a
    }
    if (run.length) visit(run, b)
  }
}

/** Marks window panes in the walls. They block the way like a wall but are drawn as glass. */
export const WINDOW = 2

export function hollowWalls(r: Raster): Uint8Array {
  const { w, h } = r, ink = withoutText(w, h, r.faint ?? r.ink)
  const size = Math.max(w, h), min = Math.max(10, Math.round(size * 0.019)), limit = Math.max(8, Math.round(size * 0.035))
  const plain = ink.map((v) => (v === 1 ? 1 : 0)), any = ink.map((v) => (v ? 1 : 0))
  const dirs = [true, false].map((horizontal) => {
    const lines = (from: Uint8Array) => {
      const mask = new Uint8Array(w * h)
      for (const s of strokes(from, w, h, horizontal, min)) for (let b = s.b0; b < s.b1; b++) mask[horizontal ? s.a * w + b : b * w + s.a] = 1
      return mask
    }
    return { horizontal, mask: lines(plain), every: lines(any) }
  })
  /** Merges touching rows into one stroke: [first, last] pairs */
  const bands = (run: number[]) => {
    const out: [number, number][] = []
    for (const a of run) { const l = out[out.length - 1]; if (l && a - l[1] <= 1) l[1] = a; else out.push([a, a]) }
    return out
  }
  /** How many evenly spaced gaps the k-th one belongs to. Three or more are stairs or window panes, not wall faces. */
  const row = (b: [number, number][], k: number) => {
    const g = (i: number) => b[i + 1][0] - b[i][1], v = g(k), like = (i: number) => Math.abs(g(i) - v) <= Math.max(1, v * 0.3)
    let from = k, to = k
    while (from > 0 && like(from - 1)) from--
    while (to + 2 < b.length && like(to + 1)) to++
    return { from, to, single: to - from < 2 }
  }

  // The usual wall thicknesses are the spacings with the most line length behind them.
  const hist = new Float64Array(limit + 2)
  for (const { horizontal, mask } of dirs) gaps(mask, w, h, horizontal, limit, (run) => {
    const b = bands(run)
    for (let k = 0; k + 1 < b.length; k++) { const v = b[k + 1][0] - b[k][1]; if (v >= 3 && v <= limit && row(b, k).single) hist[v]++ }
  })
  const near = hist.map((_, i) => (hist[i - 1] ?? 0) + hist[i] + (hist[i + 1] ?? 0))
  const top = Math.max(...near)
  // Outer walls are about twice as thick as inner ones. Wider spacings are worktops or dimension lines.
  const least = hist.findIndex((_, i) => i >= 3 && near[i] >= top * 0.3)
  let thick = 0
  for (let i = least; i <= Math.min(limit, Math.max(least + 3, least * 2.6)); i++) if (near[i] >= top * 0.2) thick = i
  if (!top) return new Uint8Array(w * h)
  thick += 2

  const middle = (s: number[][], k: number) => {
    if (k < 0 || k + 2 >= s.length) return false
    const a = s[k + 1][0] - s[k][1], b = s[k + 2][0] - s[k + 1][1]
    return Math.abs(a - b) <= 1 && Math.max(a, b) < least - 1 && s[k + 2][1] - s[k][0] <= thick + 1
  }
  const fill = new Uint8Array(w * h), glass = new Uint8Array(w * h)
  for (const { horizontal, every } of dirs) gaps(every, w, h, horizontal, thick, (run, b) => {
    const s = bands(run)
    for (let k = 0; k + 1 < s.length; k++) {
      const { from, to, single } = row(s, k)
      if (!single && s[to + 1][1] - s[from][0] <= thick + 1) for (let a = s[from][0]; a <= s[to + 1][1]; a++) glass[horizontal ? a * w + b : b * w + a] = 1
    }
    // The commonest window is a third line down the middle of the wall.
    for (let k = 0; k + 2 < s.length; k++) if (middle(s, k)) for (let a = s[k][0]; a <= s[k + 2][1]; a++) glass[horizontal ? a * w + b : b * w + a] = 1
    // In a small image the panes run together into one thick stripe.
    for (let k = 0; k < s.length; k++) {
      let e = k
      while (e + 1 < s.length && s[e + 1][0] - s[e][1] <= 2) e++
      const span = s[e][1] - s[k][0] + 1
      if (span >= Math.max(5, thick * 0.4) && span <= thick + 1) for (let a = s[k][0]; a <= s[e][1]; a++) glass[horizontal ? a * w + b : b * w + a] = 1
      k = e
    }
  })
  for (const { horizontal, mask } of dirs) gaps(mask, w, h, horizontal, thick, (run, b) => {
    const s = bands(run)
    for (let k = 0; k + 1 < s.length; k++) {
      const v = s[k + 1][0] - s[k][1]
      if (v < 3 || v > thick || !row(s, k).single || middle(s, k) || middle(s, k - 1)) continue
      for (let a = s[k][0]; a <= s[k + 1][1]; a++) fill[horizontal ? a * w + b : b * w + a] = 1
    }
  })
  // Corners and joints: follow each hollow wall out of its open end, for no more than a wall's thickness.
  let edge: number[] = []
  for (let i = 0; i < fill.length; i++) if (fill[i] && !ink[i]) edge.push(i)
  for (let step = 0; step < thick && edge.length; step++) {
    const next: number[] = []
    for (const i of edge) {
      const x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < fill.length && !fill[j] && !ink[j]) { fill[j] = 2; next.push(j) }
    }
    edge = next
  }
  // Still spreading after that far means it ran out into a room or doorway, so that part is not wall.
  const loose = new Uint8Array(w * h)
  for (const i of edge) loose[i] = 1
  const tight = (i: number, d: number) => {
    let n = 1
    for (const k of [-d, d]) for (let j = i + k; n <= thick + 1 && j >= 0 && j < ink.length && !ink[j]; j += k) n++
    return n <= thick + 1
  }
  for (const c of blobs(w, h, (i) => fill[i] === 2)) {
    const spilled = c.cells.some((i) => loose[i])
    for (const i of c.cells) fill[i] = !spilled || tight(i, 1) || tight(i, w) ? 1 : 0
  }
  // Small closed boxes between a window and a corner belong to the wall. Long thin ones are window panes or door leaves.
  for (const c of blobs(w, h, (i) => !ink[i] && !fill[i], thick * thick * 4)) {
    const small = Math.min(c.x1 - c.x0, c.y1 - c.y0) + 1, large = Math.max(c.x1 - c.x0, c.y1 - c.y0) + 1
    if (large > thick * 2 || small < Math.max(3, thick * 0.3) || large > small * 3 || c.cells.length < (c.x1 - c.x0 + 1) * (c.y1 - c.y0 + 1) * 0.8) continue
    const beside = c.cells.some((i) => [-2, 2, -2 * w, 2 * w].some((d) => fill[i + d]))
    if (beside) for (const i of c.cells) fill[i] = 1
  }
  // Close hairline breaks inside a wall.
  for (const d of [1, w]) for (let i = d; i < fill.length; i++) if (!fill[i] && fill[i - d] === 1) {
    let j = i
    while (j < fill.length && !fill[j] && !ink[j] && (j - i) / d <= thick * 0.6) j += d
    if (j > i && j < fill.length && fill[j] === 1) for (let q = i; q < j; q += d) fill[q] = 1
  }
  // The lines drawn around the wall are part of it.
  const faces: number[] = []
  for (let i = w; i < fill.length - w; i++) if (ink[i] && !fill[i] && [i - 1, i + 1, i - w, i + w].filter((j) => fill[j]).length >= 1) faces.push(i)
  for (const i of faces) fill[i] = 1
  // Panes only count as a window where they carry on from a wall.
  for (const c of blobs(w, h, (i) => glass[i] === 1 && !fill[i])) {
    const long = Math.max(c.x1 - c.x0, c.y1 - c.y0) + 1
    if (long >= thick * 1.5 && c.cells.some((i) => [-3, 3, -3 * w, 3 * w].some((d) => fill[i + d] === 1))) for (const i of c.cells) fill[i] = WINDOW
  }
  return keepBuilding(fill, w, h, thick * 6)
}

interface Blob { cells: number[]; x0: number; x1: number; y0: number; y1: number }
/** Connected groups of pixels, leaving out those with more than `most` */
function blobs(w: number, h: number, ok: (i: number) => boolean, most = Infinity, diagonal = false): Blob[] {
  const seen = new Uint8Array(w * h), out: Blob[] = []
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !ok(s)) continue
    const b: Blob = { cells: [s], x0: w, x1: 0, y0: h, y1: 0 }
    seen[s] = 1
    for (let k = 0; k < b.cells.length; k++) {
      const i = b.cells[k], x = i % w, y = (i / w) | 0
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || (!diagonal && dx && dy)) continue
        const X = x + dx, Y = y + dy, j = Y * w + X
        if (X >= 0 && Y >= 0 && X < w && Y < h && !seen[j] && ok(j)) { seen[j] = 1; b.cells.push(j) }
      }
    }
    if (b.cells.length <= most) out.push(b)
  }
  return out
}

/** The drawing without letters and other small separate marks */
function withoutText(w: number, h: number, ink: Uint8Array): Uint8Array {
  const out = new Uint8Array(ink), size = Math.max(w, h) * 0.045
  for (const b of blobs(w, h, (i) => ink[i] > 0, Infinity, true)) if (Math.max(b.x1 - b.x0, b.y1 - b.y0) < size) for (const i of b.cells) out[i] = 0
  return out
}

/** Drops anything standing apart from the building, such as a title. */
function keepBuilding(m: Uint8Array, w: number, h: number, reach: number): Uint8Array {
  const c = Math.max(1, Math.round(reach / 2)), W = Math.ceil(w / c), H = Math.ceil(h / c)
  const n = new Uint32Array(W * H), id = new Int32Array(W * H).fill(-1)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) n[Math.floor(y / c) * W + Math.floor(x / c)]++
  let best = -1, most = 0, ids = 0
  for (let s = 0; s < n.length; s++) {
    if (!n[s] || id[s] >= 0) continue
    const q = [s]
    id[s] = ids
    let sum = 0
    for (let k = 0; k < q.length; k++) {
      const x = q[k] % W, y = Math.floor(q[k] / W)
      sum += n[q[k]]
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const X = x + dx, Y = y + dy
        if (X < 0 || Y < 0 || X >= W || Y >= H || !n[Y * W + X] || id[Y * W + X] >= 0) continue
        id[Y * W + X] = ids; q.push(Y * W + X)
      }
    }
    if (sum > most) { most = sum; best = ids }
    ids++
  }
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x] && id[Math.floor(y / c) * W + Math.floor(x / c)] === best) out[y * w + x] = m[y * w + x]
  return out
}
