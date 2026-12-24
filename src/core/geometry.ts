// Turns wall pixels into floor space, rooms, doors, exits and walking distances.
import { bounds, type Raster } from './plan'
import type { Door, Exit, Grid, Model, Room } from './types'

export const idx = (g: Grid, x: number, y: number) => {
  const cx = Math.min(g.w - 1, Math.max(0, Math.floor(x / g.cell)))
  const cy = Math.min(g.h - 1, Math.max(0, Math.floor(y / g.cell)))
  return cy * g.w + cx
}
export const cx = (g: Grid, i: number) => ((i % g.w) + 0.5) * g.cell
export const cy = (g: Grid, i: number) => (Math.floor(i / g.w) + 0.5) * g.cell

/** Distance in cells from every cell to the nearest set cell (chamfer approximation, ignores walls). */
export function distTo(m: Uint8Array, w: number, h: number): Float32Array {
  const d = new Float32Array(w * h).fill(1e6)
  const D = Math.SQRT2
  for (let i = 0; i < d.length; i++) if (m[i]) d[i] = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    let v = d[i]
    if (x > 0) v = Math.min(v, d[i - 1] + 1)
    if (y > 0) {
      v = Math.min(v, d[i - w] + 1)
      if (x > 0) v = Math.min(v, d[i - w - 1] + D)
      if (x < w - 1) v = Math.min(v, d[i - w + 1] + D)
    }
    d[i] = v
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x
    let v = d[i]
    if (x < w - 1) v = Math.min(v, d[i + 1] + 1)
    if (y < h - 1) {
      v = Math.min(v, d[i + w] + 1)
      if (x < w - 1) v = Math.min(v, d[i + w + 1] + D)
      if (x > 0) v = Math.min(v, d[i + w - 1] + D)
    }
    d[i] = v
  }
  return d
}

/** Connected groups of cells where `ok` holds. */
function components(ok: (i: number) => boolean, w: number, h: number, diagonal = false): number[][] {
  const seen = new Uint8Array(w * h)
  const out: number[][] = []
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !ok(s)) continue
    const group = [s]
    seen[s] = 1
    for (let k = 0; k < group.length; k++) {
      const i = group[k], x = i % w, y = (i / w) | 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || (!diagonal && dx && dy)) continue
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const n = ny * w + nx
        if (!seen[n] && ok(n)) { seen[n] = 1; group.push(n) }
      }
    }
    out.push(group)
  }
  return out
}

const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const

/** For each cell, which of its 8 neighbours can be stepped to, one bit each. Slow to work out, so repeated walks on one grid share it. */
export function links({ w, h, inside }: Grid): Uint8Array {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside[y * w + x]) for (let k = 0; k < 8; k++) {
    const [dx, dy] = AROUND[k], nx = x + dx, ny = y + dy
    if (nx < 0 || ny < 0 || nx >= w || ny >= h || !inside[ny * w + nx]) continue
    if (dx && dy && (!inside[y * w + nx] || !inside[ny * w + x])) continue // no squeezing past corners
    out[y * w + x] |= 1 << k
  }
  return out
}

/**
 * Walking distance in metres to the nearest source, going around walls.
 * `start` adds a head start per source (queue time), `cost` scales the step into each cell (smoke) and is never below 1.
 */
export function walk(g: Grid, sources: number[], start?: ArrayLike<number>, cost?: ArrayLike<number>, to = links(g)): Float32Array {
  const { w, h, cell, inside } = g
  const dist = new Float32Array(w * h).fill(Infinity), done = new Uint8Array(w * h)
  // Cells wait in bins narrower than the shortest step, so no cell in a bin can shorten the way to another in the same bin.
  // That gives the same distances as a sorted queue, without the sorting.
  const width = cell * 0.99
  let first = new Int32Array(1024).fill(-1), next = new Int32Array(w * h), item = new Int32Array(w * h), used = 0, last = -1
  const push = (i: number, d: number) => {
    const b = Math.floor(d / width)
    if (b >= first.length) { const f = new Int32Array(Math.max(b + 1, first.length * 2)).fill(-1); f.set(first); first = f }
    if (used === item.length) { const n = new Int32Array(used * 2), m = new Int32Array(used * 2); n.set(next); m.set(item); next = n; item = m }
    item[used] = i; next[used] = first[b]; first[b] = used++
    if (b > last) last = b
  }
  sources.forEach((s, k) => {
    const d = start ? start[k] : 0
    if (inside[s] && d < dist[s]) { dist[s] = d; push(s, d) }
  })
  const step = AROUND.map(([dx, dy]) => (dx && dy ? Math.SQRT2 : 1) * cell), off = AROUND.map(([dx, dy]) => dy * w + dx)
  for (let b = 0; b <= last; b++) for (let q = first[b]; q >= 0; q = first[b]) {
    first[b] = next[q]
    const i = item[q]
    if (done[i]) continue
    done[i] = 1
    const ways = to[i], here = dist[i]
    for (let k = 0; k < 8; k++) {
      if (!(ways & (1 << k))) continue
      const n = i + off[k]
      if (done[n]) continue
      const d = here + (cost ? step[k] * cost[n] : step[k])
      if (d < dist[n]) { dist[n] = d; push(n, d) }
    }
  }
  return dist
}

export function buildGrid(walls: Uint8Array, r: Raster, mPerPx: number): Grid | null {
  const b = bounds(walls, r.w, r.h)
  if (!b) return null
  const margin = 4 // metres of outside around the building
  const W = (b.x1 - b.x0) * mPerPx + 2 * margin, H = (b.y1 - b.y0) * mPerPx + 2 * margin
  // A house needs finer cells than an office floor, or its doors and small rooms blur together.
  const cell = Math.max(W * H < 420 ? 0.1 : 0.2, Math.sqrt((W * H) / 150000))
  const w = Math.ceil(W / cell), h = Math.ceil(H / cell)
  const px0 = b.x0 - margin / mPerPx, py0 = b.y0 - margin / mPerPx
  const count = new Uint16Array(w * h)
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (walls[y * r.w + x]) {
    count[Math.floor(((y + 0.5 - py0) * mPerPx) / cell) * w + Math.floor(((x + 0.5 - px0) * mPerPx) / cell)]++
  }
  // On a very large floor the cells are bigger than the walls are thick, so less wall has to count.
  const need = Math.max(1, (cell > 0.3 ? 0.12 : 0.2) * (cell / mPerPx) ** 2)
  const wall = new Uint8Array(w * h)
  for (let i = 0; i < wall.length; i++) wall[i] = count[i] >= need ? 1 : 0

  return { w, h, cell, px0, py0, mPerPx, wall, inside: findInside(wall, w, h, cell), room: new Int16Array(w * h).fill(-1) }
}

/** Floor inside the building: seal gaps up to a certain width, then flood from outside. */
function findInside(wall: Uint8Array, w: number, h: number, cell: number, widest = false): Uint8Array {
  const wd = distTo(wall, w, h)
  const attempt = (gap: number) => {
    const r = gap / 2 / cell + 0.4 // a little over, because distances on the grid are rounded
    const start = components((i) => wd[i] > r, w, h).filter((c) => c.includes(0))[0] ?? []
    const out0 = new Uint8Array(w * h)
    for (const i of start) out0[i] = 1
    const od = distTo(out0, w, h)
    const inside = new Uint8Array(w * h)
    const parts = components((i) => !wall[i] && od[i] > r + 0.6, w, h), main = Math.max(0, ...parts.map((c) => c.length))
    for (const c of parts) {
      // Slivers in outer corners are an artefact of sealing, and small detached pieces are yards or planters.
      if (c.length * cell * cell >= 2 && (widest || c.length >= main * 0.1)) for (const i of c) inside[i] = 1
    }
    let n = 0
    for (let i = 0; i < inside.length; i++) n += inside[i]
    return { inside, n }
  }
  // Use the narrowest seal that still captures the building, so wide shopfronts do not leak.
  // A porch or lawn that opens wide to the street stays outside, because the rest is found without it.
  const tries = [1.9, 2.4, 3.2, 4.4, 6].map(attempt)
  const most = Math.max(...tries.map((t) => t.n))
  return tries.find((t) => t.n >= most * (widest ? 1 : 0.7))!.inside
}

/** Clear opening through (x, y) metres, measured on the drawing itself for accuracy. */
function measure(walls: Uint8Array, ink: Uint8Array, r: Raster, g: Grid, x: number, y: number, search = 0.3, along?: 'x' | 'y') {
  const px = Math.round(x / g.mPerPx + g.px0), py = Math.round(y / g.mPerPx + g.py0)
  const reach = Math.ceil(7 / g.mPerPx), off = Math.ceil(search / g.mPerPx), near = Math.ceil(0.2 / g.mPerPx)
  const at = (m: Uint8Array, a: number, b: number) => a >= 0 && b >= 0 && a < r.w && b < r.h && m[b * r.w + a] > 0
  let best = { width: Infinity, inked: 0, x, y }
  for (const horizontal of along ? [along === 'x'] : [true, false]) {
    // Nearest rows first, so equal widths resolve to the closest one
    for (let n = 0; n <= 2 * off; n++) {
      const o = n % 2 ? (n + 1) / 2 : -n / 2
      const x0 = horizontal ? px : px + o, y0 = horizontal ? py + o : py
      if (at(walls, x0, y0)) continue
      let a = 0, b = 0
      while (a < reach && !at(walls, horizontal ? x0 - a : x0, horizontal ? y0 : y0 - a)) a++
      while (b < reach && !at(walls, horizontal ? x0 + b : x0, horizontal ? y0 : y0 + b)) b++
      if (a >= reach || b >= reach) continue
      const width = (a + b - 1) * g.mPerPx
      if (width >= best.width) continue
      // Windows are drawn as straight lines across the gap. Door swings and gates cross it at an angle.
      let hit = 0
      for (let q = -near; q <= near; q++) {
        let n = 0
        for (let k = -a + 1; k < b; k++) if (at(ink, horizontal ? x0 + k : x0 + q, horizontal ? y0 + q : y0 + k) || at(ink, horizontal ? x0 + k : x0 + q + 1, horizontal ? y0 + q + 1 : y0 + k)) n++
        hit = Math.max(hit, n)
      }
      best = {
        width, inked: hit / Math.max(1, a + b - 1),
        x: (x0 + (horizontal ? (b - a) / 2 : 0) - g.px0) * g.mPerPx, y: (y0 + (horizontal ? 0 : (b - a) / 2) - g.py0) * g.mPerPx,
      }
    }
  }
  return best
}

/** `marks` are spots, in image pixels, whose space the user switched between indoors and outdoors. */
export function buildModel(walls: Uint8Array, r: Raster, mPerPx: number, floor: 'ground' | 'upper', marks: { x: number; y: number }[] = [], labels: RoomLabel[] = []): Model | null {
  const g = buildGrid(walls, r, mPerPx)
  if (!g) return null
  const cellOf = (q: { x: number; y: number }) => idx(g, (q.x - g.px0) * mPerPx, (q.y - g.py0) * mPerPx)
  const spots = labels.map(cellOf)
  const m = readGrid(g, walls, r, floor, spots)
  const at = marks.map(cellOf)
  // A click turns a space outdoors or back again. A space labelled as open to the sky starts outdoors.
  const flip = new Set<number>()
  for (const i of at) if (g.inside[i]) { const id = g.room[i]; if (!flip.delete(id)) flip.add(id) }
  const outdoors = new Set(flip)
  labels.forEach((l, k) => { const id = g.inside[spots[k]] ? g.room[spots[k]] : -1; if (l.open && id >= 0 && !labels.some((q, j) => !q.open && g.room[spots[j]] === id)) { if (flip.has(id)) outdoors.delete(id); else outdoors.add(id) } })
  if (!marks.length && !outdoors.size) return m
  // Two clicks on the same outside space cancel out.
  const add = at.filter((i) => !g.inside[i])
  const inside = g.inside.map((v, i) => (v && !outdoors.has(g.room[i]) ? 1 : 0))
  if (add.length) {
    const wide = findInside(g.wall, g.w, g.h, g.cell, true)
    for (const c of components((i) => wide[i] === 1 && !g.inside[i], g.w, g.h)) if (add.filter((i) => c.includes(i)).length % 2) for (const i of c) inside[i] = 1
  }
  if (!inside.includes(1)) return m
  return readGrid({ ...g, inside, room: new Int16Array(g.w * g.h).fill(-1) }, walls, r, floor, spots)
}

export interface RoomLabel { x: number; y: number; open?: boolean }

function readGrid(g: Grid, walls: Uint8Array, r: Raster, floor: 'ground' | 'upper', spots: number[] = []): Model {
  const { w, h, cell, wall, inside, room } = g
  const n = w * h

  // Outside doors: inside cells that touch outside air.
  const edge = (i: number) => {
    if (!inside[i]) return false
    const x = i % w
    return (x > 0 && !inside[i - 1] && !wall[i - 1]) || (x < w - 1 && !inside[i + 1] && !wall[i + 1]) ||
      (i >= w && !inside[i - w] && !wall[i - w]) || (i < n - w && !inside[i + w] && !wall[i + w])
  }
  // Only doors that lead to the street are a way out, not doors to an enclosed yard or light shaft.
  const street = streetOf(g)
  const exits: Exit[] = []
  for (const c of components(edge, w, h, true)) {
    const mx = c.reduce((s, i) => s + cx(g, i), 0) / c.length, my = c.reduce((s, i) => s + cy(g, i), 0) / c.length
    const xs = c.map((i) => i % w), ys = c.map((i) => Math.floor(i / w))
    const dx = Math.max(...xs) - Math.min(...xs) + 1, dy = Math.max(...ys) - Math.min(...ys) + 1
    // The sealed edge bows into the room behind a wide gap, so search a little way for the wall line.
    const m = measure(walls, r.ink, r, g, mx, my, 1.4, dx > dy * 1.5 ? 'x' : dy > dx * 1.5 ? 'y' : undefined)
    // Measuring runs along the page, so a door in a slanted wall can read far too wide. It is never much wider than the gap itself.
    const span = Math.hypot(dx, dy) * cell
    const width = Number.isFinite(m.width) && m.width < span * 1.5 + 0.5 ? m.width : span
    if (width < 0.5) continue
    const isWindow = m.inked > 0.8
    exits.push({ id: `D${exits.length + 1}`, kind: 'door', x: m.x, y: m.y, width: round(width), open: !isWindow && floor === 'ground' && c.some((i) => street[i - 1] || street[i + 1] || street[i - w] || street[i + w]), cells: c })
  }

  // Rooms: shrink the floor until doorways pinch shut, label the pieces, then grow them back.
  const wd = distTo(wall, w, h)
  const seeds = components((i) => inside[i] === 1 && wd[i] * cell > 0.62, w, h).filter((c) => c.length * cell * cell > 0.25)
  // Toilets and stores are too narrow for that, so they get a second look with a smaller pinch.
  const taken = new Uint8Array(n)
  for (const s of seeds) for (const i of s) taken[i] = 1
  for (const c of components((i) => inside[i] === 1 && wd[i] * cell > 0.42, w, h)) if (c.length * cell * cell > 0.15 && !c.some((i) => taken[i])) seeds.push(c)
  let ids = 0
  const queue: number[] = []
  for (const s of seeds) { for (const i of s) { room[i] = ids; queue.push(i) } ids++ }
  const grow = () => {
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k], x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < n && inside[j] && room[j] < 0) { room[j] = room[i]; queue.push(j) }
      }
    }
    queue.length = 0
  }
  grow()
  for (const c of components((i) => inside[i] === 1 && room[i] < 0, w, h)) { for (const i of c) room[i] = ids; ids++ }
  ids = splitByName(g, wd, spots, ids)

  const rooms: Room[] = Array.from({ length: ids }, (_, id) => ({ id, name: `Room ${id + 1}`, area: 0, x: 0, y: 0, perimeter: 0 }))
  let area = 0
  for (let i = 0; i < n; i++) if (room[i] >= 0) {
    const R = rooms[room[i]]
    R.area += cell * cell; R.x += cx(g, i); R.y += cy(g, i)
    area += cell * cell
    const x = i % w
    if ((x > 0 && wall[i - 1]) || (x < w - 1 && wall[i + 1]) || (i >= w && wall[i - w]) || (i < n - w && wall[i + w])) R.perimeter += cell
  }
  // Label at the widest point, so L-shaped rooms are not labelled through a wall.
  const bestAt = new Int32Array(ids).fill(-1)
  for (let i = 0; i < n; i++) if (room[i] >= 0 && (bestAt[room[i]] < 0 || wd[i] > wd[bestAt[room[i]]])) bestAt[room[i]] = i
  rooms.forEach((R) => { R.x = cx(g, bestAt[R.id]); R.y = cy(g, bestAt[R.id]) })

  // Interior doors: where two rooms meet.
  const doors: Door[] = []
  const pairs = new Map<number, Set<number>>()
  for (let i = 0; i < n; i++) if (room[i] >= 0) for (const j of [i % w < w - 1 ? i + 1 : -1, i + w]) {
    if (j < 0 || j >= n || room[j] < 0 || room[j] === room[i]) continue
    const k = Math.min(room[i], room[j]) * 10000 + Math.max(room[i], room[j])
    if (!pairs.has(k)) pairs.set(k, new Set())
    pairs.get(k)!.add(i).add(j)
  }
  for (const [k, set] of pairs) for (const c of components((i) => set.has(i), w, h, true)) {
    const mx = c.reduce((s, i) => s + cx(g, i), 0) / c.length, my = c.reduce((s, i) => s + cy(g, i), 0) / c.length
    const m = measure(walls, r.ink, r, g, mx, my)
    const width = Number.isFinite(m.width) ? m.width : (c.length / 2) * cell
    if (width >= 0.4) doors.push({ a: Math.floor(k / 10000), b: k % 10000, x: mx, y: my, width: round(width) })
  }

  for (const s of findStairs(walls, r, g)) {
    const id = `S${exits.filter((e) => e.kind === 'stair').length + 1}`
    exits.push({ ...s, id, open: floor === 'upper' })
  }
  return { grid: g, rooms, doors, exits, equipment: [], area }
}

/**
 * Rooms that open wide into each other look like one. Where the drawing names several spaces in one, each name
 * first claims the straight-sided space it stands in. What is left goes to the widest neighbour first, so spaces
 * meet at the narrowest place between them.
 */
function splitByName(g: Grid, wd: Float32Array, spots: number[], ids: number): number {
  const { w, h, room, inside } = g, near = Math.ceil(0.5 / g.cell)
  const by = new Map<number, number[]>()
  for (const s of spots) {
    // Writing can sit partly on a wall, so look a little way around it.
    let at = -1, d = Infinity
    for (let dy = -near; dy <= near; dy++) for (let dx = -near; dx <= near; dx++) {
      const x = (s % w) + dx, y = ((s / w) | 0) + dy, i = y * w + x
      if (x >= 0 && y >= 0 && x < w && y < h && inside[i] && Math.hypot(dx, dy) < d) { d = Math.hypot(dx, dy); at = i }
    }
    if (at >= 0) by.set(room[at], [...(by.get(room[at]) ?? []), at])
  }
  for (const [id, seeds] of by) {
    if (seeds.length < 2) continue
    const owner = new Map<number, number>(seeds.map((s, k) => [s, k]))
    /** Goes along the room from a spot for as long as its width stays about the same */
    const strip = (s: number, across: number) => {
      const along = across === 1 ? w : 1
      const span = (i: number) => { let a = i, b = i; while (room[a - across] === id) a -= across; while (room[b + across] === id) b += across; return [a, b] }
      const n = (q: number[]) => (q[1] - q[0]) / across + 1, first = n(span(s)), cells: number[] = []
      for (const dir of [along, -along]) for (let i = dir > 0 ? s : s - along; room[i] === id; i += dir) {
        const q = span(i)
        if (Math.abs(n(q) - first) > Math.max(2, first * 0.15)) break
        for (let c = q[0]; c <= q[1]; c += across) cells.push(c)
      }
      return { cells, width: first }
    }
    seeds.map((s, k) => ({ k, cells: [strip(s, 1), strip(s, w)].filter((c) => !c.cells.some((i) => i !== s && seeds.includes(i))).sort((a, b) => a.width - b.width)[0]?.cells ?? [] }))
      .sort((a, b) => a.cells.length - b.cells.length)
      .forEach(({ k, cells }) => { for (const i of cells) if (!owner.has(i)) owner.set(i, k) })
    const buckets: [number, number][][] = [], level = (i: number) => Math.round((wd[i] * g.cell) / 0.05)
    const reach = (i: number, k: number) => {
      const x = i % w
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < room.length && room[j] === id && !owner.has(j)) (buckets[level(j)] ??= []).push([j, k])
    }
    for (const [i, k] of [...owner]) reach(i, k)
    for (let v = buckets.length - 1; v >= 0;) {
      const take = buckets[v]
      if (!take?.length) { v--; continue }
      buckets[v] = []
      for (const [i, k] of take) if (!owner.has(i)) { owner.set(i, k); reach(i, k) }
      v = buckets.length - 1
    }
    for (const [i, k] of owner) if (k) room[i] = ids + k - 1
    ids += seeds.length - 1
  }
  return ids
}

const round = (v: number) => Math.round(v * 100) / 100

/** Stairs are drawn as five or more parallel lines at an even, foot-sized spacing. */
function findStairs(walls: Uint8Array, r: Raster, g: Grid): Omit<Exit, 'id' | 'open'>[] {
  const m = g.mPerPx
  const flights: { x: number; y: number; w: number; h: number; width: number; tread: number; n: number }[] = []
  for (const horizontal of [true, false]) {
    const A = horizontal ? r.h : r.w, B = horizontal ? r.w : r.h
    const thin = (a: number, b: number) => {
      const i = horizontal ? a * r.w + b : b * r.w + a
      return r.ink[i] === 1 && !walls[i]
    }
    const lines: { a: number; b0: number; b1: number }[] = []
    const min = 0.6 / m, max = 4 / m
    for (let a = 0; a < A; a++) {
      let start = -1
      for (let b = 0; b <= B; b++) {
        const on = b < B && thin(a, b)
        if (on && start < 0) start = b
        if (!on && start >= 0) {
          const len = b - start
          if (len >= min && len <= max) {
            const prev = lines.find((l) => a - l.a <= 2 && a - l.a > 0 && Math.abs(l.b0 - start) < 4 && Math.abs(l.b1 - b) < 4)
            if (prev) prev.a = a // same stroke, more than one pixel thick
            else lines.push({ a, b0: start, b1: b })
          }
          start = -1
        }
      }
    }
    lines.sort((p, q) => p.a - q.a)
    const used = new Set<number>()
    lines.forEach((l, k) => {
      if (used.has(k)) return
      const run = [k]
      let step = 0
      for (let q = k + 1; q < lines.length; q++) {
        const last = lines[run[run.length - 1]], c = lines[q]
        const gap = c.a - last.a
        if (gap * m > 0.45) break
        if (used.has(q) || Math.abs(c.b0 - l.b0) * m > 0.1 || Math.abs(c.b1 - l.b1) * m > 0.1) continue
        if (gap * m < 0.18 || (step && Math.abs(gap - step) > Math.max(2, step * 0.15))) continue
        step = step || gap
        run.push(q)
      }
      if (run.length < 5) return
      run.forEach((q) => used.add(q))
      const a0 = l.a, a1 = lines[run[run.length - 1]].a
      const width = (l.b1 - l.b0) * m, tread = ((a1 - a0) / (run.length - 1)) * m
      const bx = (l.b0 - (horizontal ? g.px0 : g.py0)) * m, ax = (a0 - (horizontal ? g.py0 : g.px0)) * m
      flights.push(horizontal
        ? { x: bx, y: ax, w: width, h: (a1 - a0) * m, width, tread, n: run.length }
        : { x: ax, y: bx, w: (a1 - a0) * m, h: width, width, tread, n: run.length })
    })
  }
  // Two flights side by side are one staircase.
  const out: Omit<Exit, 'id' | 'open'>[] = []
  const taken = new Set<number>()
  flights.forEach((f, i) => {
    if (taken.has(i)) return
    const box = { x: f.x, y: f.y, x1: f.x + f.w, y1: f.y + f.h }
    let risers = f.n, width = f.width
    flights.forEach((q, j) => {
      if (j <= i || taken.has(j)) return
      const near = q.x < box.x1 + 0.5 && q.x + q.w > box.x - 0.5 && q.y < box.y1 + 0.5 && q.y + q.h > box.y - 0.5
      if (!near) return
      taken.add(j)
      box.x = Math.min(box.x, q.x); box.y = Math.min(box.y, q.y)
      box.x1 = Math.max(box.x1, q.x + q.w); box.y1 = Math.max(box.y1, q.y + q.h)
      risers = Math.max(risers, q.n); width = Math.min(width, q.width)
    })
    const s = stairAt(g, { x: box.x, y: box.y, w: box.x1 - box.x, h: box.y1 - box.y }, width)
    if (s.cells.length) out.push({ ...s, tread: Math.round(f.tread * 1000) / 1000, risers })
  })
  return out
}

export function stairAt(g: Grid, rect: { x: number; y: number; w: number; h: number }, width: number): Omit<Exit, 'id' | 'open'> {
  const cells: number[] = []
  for (let i = 0; i < g.inside.length; i++) if (g.inside[i]) {
    const x = cx(g, i), y = cy(g, i)
    if (x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h) cells.push(i)
  }
  return { kind: 'stair', x: rect.x + rect.w / 2, y: rect.y + rect.h / 2, width: round(width), cells, rect }
}

/** Open ground that joins the street, so not a light shaft or a walled yard */
function streetOf(g: Grid): Uint8Array {
  const street = new Uint8Array(g.w * g.h)
  for (const i of components((i) => !g.inside[i] && !g.wall[i], g.w, g.h).find((c) => c.includes(0)) ?? []) street[i] = 1
  return street
}

/** Every place on the outer wall where a new exit door could be cut. */
export function wallSites(g: Grid): { i: number; dx: number; dy: number; depth: number }[] {
  const out: { i: number; dx: number; dy: number; depth: number }[] = [], street = streetOf(g)
  for (let i = 0; i < g.inside.length; i++) if (g.inside[i]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let x = i % g.w, y = (i / g.w) | 0, depth = 0
    for (;;) {
      x += dx; y += dy
      if (x < 0 || y < 0 || x >= g.w || y >= g.h || !g.wall[y * g.w + x]) break
      depth++
    }
    if (depth && depth * g.cell <= 0.9 && x >= 0 && y >= 0 && x < g.w && y < g.h && street[y * g.w + x]) out.push({ i, dx, dy, depth })
  }
  return out
}

/** Builds an exit door at a wall site. Returns null when the wall there is too short. */
export function doorAt(g: Grid, site: { i: number; dx: number; dy: number; depth: number }, width: number, id: string): Exit | null {
  const half = Math.round(width / g.cell / 2)
  const sx = site.i % g.w, sy = (site.i / g.w) | 0
  const cells: number[] = [], cut: number[] = []
  for (let k = -half; k <= half; k++) {
    const x = sx + k * Math.abs(site.dy), y = sy + k * Math.abs(site.dx)
    if (x < 0 || y < 0 || x >= g.w || y >= g.h) return null
    const i = y * g.w + x
    if (!g.inside[i]) return null
    cells.push(i)
    for (let d = 1; d <= site.depth; d++) {
      const j = (y + site.dy * d) * g.w + x + site.dx * d
      if (!g.wall[j]) return null
      cut.push(j)
    }
  }
  return {
    id, kind: 'door', width, open: true, added: true, cells, cut,
    x: cx(g, site.i) + (site.dx * (site.depth + 1) * g.cell) / 2, y: cy(g, site.i) + (site.dy * (site.depth + 1) * g.cell) / 2,
  }
}
