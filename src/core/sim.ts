// Burn simulation. Smoke uses a two-zone model: each room has a hot smoke layer above clear air,
// fed by the fire plume and by flow through doorways. People are individual walkers.
// Simplified for comparing designs. It is not a validated prediction of a real fire.
import { cx, cy, links, walk } from './geometry'
import type { Exit, Grid, Model, Settings } from './types'

export type FireSize = 'medium' | 'fast' | 'ultra'
/** Standard t-squared growth rates, kW/s², and a peak for each */
export const FIRES: Record<FireSize, { label: string; alpha: number; peak: number }> = {
  medium: { label: 'Slow burn (furniture)', alpha: 0.0117, peak: 2500 },
  fast: { label: 'Fast (stacked boxes)', alpha: 0.0469, peak: 5000 },
  ultra: { label: 'Very fast (foam, fuel)', alpha: 0.1876, peak: 8000 },
}

/** How fast a fire usually grows in each kind of building (EN 1991-1-2, Table E.5: homes, offices and classrooms medium, shops fast) */
export const FIRE_FOR: Record<Settings['use'], FireSize> = { apartment: 'medium', office: 'medium', school: 'medium', shop: 'fast', factory: 'fast' }

const T0 = 293, CP = 1.0, G = 9.81, SOFFIT = 2.1, HEAD = 1.6
const SOOT = 0.05, CO = 0.03, HEAT = 20000 // yields in kg/kg, heat of combustion in kJ/kg
/** Far above any one floor. It only stops a mistyped number from freezing the computer, and the pages say so if it is reached. */
export const MAX_PEOPLE = 20000
export const DT = 0.25
const REC = 2 // steps per saved frame
export const FRAME = DT * REC

export interface Zone { m: number; E: number; soot: number; co: number }

/** Mass drawn into a fire plume over height z (NFPA 92 axisymmetric plume), kg/s */
export const plume = (Q: number, z: number) => {
  const Qc = 0.7 * Q
  if (Qc <= 0 || z <= 0) return 0
  const zl = 0.166 * Qc ** 0.4
  return z > zl ? 0.071 * Qc ** (1 / 3) * z ** (5 / 3) + 0.0018 * Qc : 0.032 * Qc ** 0.6 * z
}

export const zoneTemp = (z: Zone) => (z.m > 1e-6 ? T0 + Math.min(900, z.E / (CP * z.m)) : T0)
export const zoneVolume = (z: Zone) => (z.m * zoneTemp(z)) / 353
export const layerHeight = (z: Zone, area: number, H: number) => Math.max(0.2, H - zoneVolume(z) / area)

/** One step of smoke filling in a single room, shared by the simulation and its validation test. */
export function feedFire(z: Zone, Q: number, dt: number, area: number, H: number) {
  const h = layerHeight(z, area, H)
  const burn = (Q / HEAT) * dt
  z.m += plume(Q, h) * dt + burn
  z.E += 0.7 * Q * dt
  z.soot += SOOT * burn
  z.co += CO * burn
}

/** Metres you can see through this smoke, to a reflecting sign */
export const visibility = (z: Zone) => {
  const v = zoneVolume(z)
  return v < 1e-6 || z.soot <= 0 ? 100 : Math.min(100, 3 / ((8700 * z.soot) / v))
}

export interface Summary {
  people: number
  out: number
  overcome: number
  inside: number
  /** Seconds until the last survivor left, or null if someone never did */
  clear: number | null
  /** Seconds until smoke makes the first exit unusable, or null */
  exitLost: number | null
  detected: number | null
  sprinkler: number | null
}

export interface Result {
  frames: number
  nPeople: number
  nRooms: number
  /** Per frame and room: smoke layer height (m), visibility (m), temperature (°C) */
  layer: Float32Array
  vis: Float32Array
  temp: Float32Array
  hrr: Float32Array
  /** Per frame and person */
  px: Float32Array
  py: Float32Array
  /** 0 not yet moving, 1 walking, 2 out, 3 overcome */
  state: Uint8Array
  fire: { x: number; y: number; room: number }
  /** Seconds after which smoke has spread to each cell across its room's ceiling */
  arrival: Float32Array
  summary: Summary
}

export interface SimInput { model: Model; settings: Settings; people: number; fire: { x: number; y: number }; size: FireSize; seed: number; record: boolean }

export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** People per second through an exit (SFPE flow, less 150 mm lost to each side) */
const flowRate = (e: Exit) => (e.kind === 'stair' ? 1.01 : 1.3) * Math.max(0.3, e.width - 0.3)

export function simulate(input: SimInput): Result {
  const { model, settings: S, size, seed } = input
  const g: Grid = model.grid
  const { w, cell, inside, room } = g
  const H = S.height, rooms = model.rooms, R = rooms.length
  const rand = rng(seed)
  const exits = model.exits.filter((e) => e.open && e.cells.length)
  const N = Math.min(MAX_PEOPLE, input.people)
  const steps = Math.round(480 / DT)

  const fi = Math.floor(input.fire.y / cell) * w + Math.floor(input.fire.x / cell)
  const fr = room[fi]
  const { alpha, peak } = FIRES[size]
  // Air through the doorways limits how big a fire in one room can get.
  const vent = (list: { width: number }[]) => 1500 * list.reduce((s, d) => s + d.width * SOFFIT ** 1.5, 0)
  const cap = Math.min(peak, Math.max(300, vent([...model.doors.filter((d) => d.a === fr || d.b === fr), ...exits.filter((e) => e.kind === 'door' && room[e.cells[0]] === fr)])))

  const zones: Zone[] = rooms.map(() => ({ m: 0, E: 0, soot: 0, co: 0 }))
  const exitWidth = new Float64Array(R)
  for (const e of exits) if (e.kind === 'door') exitWidth[room[e.cells[0]]] += e.width

  // --- People
  const floorCells: number[] = []
  for (let i = 0; i < inside.length; i++) if (inside[i]) floorCells.push(i)
  const x = new Float32Array(N), y = new Float32Array(N), st = new Uint8Array(N), start = new Float32Array(N).fill(1e9)
  const pace = new Float32Array(N), delay = new Float32Array(N), dose = new Float32Array(N)
  for (let p = 0; p < N; p++) {
    let i = 0
    do { i = floorCells[Math.floor(rand() * floorCells.length)] } while (Math.hypot(cx(g, i) - input.fire.x, cy(g, i) - input.fire.y) < 1.2 && floorCells.length > 100)
    x[p] = cx(g, i) + (rand() - 0.5) * cell; y[p] = cy(g, i) + (rand() - 0.5) * cell
    pace[p] = 0.9 + rand() * 0.6
    delay[p] = 10 + 50 * rand() ** 1.5
  }

  const frames = Math.floor(steps / REC) + 1
  const rec = input.record
  const layer = new Float32Array(rec ? frames * R : 0), vis = new Float32Array(rec ? frames * R : 0), temp = new Float32Array(rec ? frames * R : 0)
  const hrr = new Float32Array(rec ? frames : 0)
  const px = new Float32Array(rec ? frames * N : 0), py = new Float32Array(rec ? frames * N : 0), state = new Uint8Array(rec ? frames * N : 0)

  const sum: Summary = { people: N, out: 0, overcome: 0, inside: N, clear: null, exitLost: null, detected: null, sprinkler: null }
  const smokeAt = new Float32Array(R).fill(-1) // when smoke first entered each room
  const from = new Int32Array(R).fill(fi)
  const z = new Float32Array(R).fill(H), V = new Float32Array(R).fill(100), T = new Float32Array(R).fill(20)
  const tokens = new Float32Array(exits.length), queue = new Float32Array(exits.length)
  const exitOf = new Int16Array(inside.length).fill(-1)
  exits.forEach((e, k) => e.cells.forEach((c) => { exitOf[c] = k }))
  let field: Float32Array = new Float32Array(0)
  let route: (() => Float32Array) | null = null
  const open = links(g), cost = new Float64Array(inside.length)
  let Q = 0, held = Infinity, done = 0, saved = 0, endAt = -1

  // People sorted into 1 m squares, to find who is near without comparing everyone with everyone
  const cols = Math.ceil(w * cell) + 3, squares = cols * (Math.ceil(g.h * cell) + 3)
  const key = (a: number, b: number) => (Math.floor(b) + 1) * cols + Math.floor(a) + 1
  // Worked out once per cell: the exit whose queue a waiting person joins, and the next cell on the way out
  const queueOf = new Int16Array(inside.length).fill(-1), onward = new Int32Array(inside.length)
  for (let i = 0; i < inside.length; i++) if (inside[i]) queueOf[i] = exits.findIndex((e) => Math.hypot(e.x - cx(g, i), e.y - cy(g, i)) < 4)
  const begin = new Int32Array(squares + 1), fill = new Int32Array(squares), who = new Int32Array(N), at = new Int32Array(N)

  for (let n = 0; n <= steps; n++) {
    const t = n * DT
    if (rec && n % REC === 0) {
      layer.set(z, saved * R); vis.set(V, saved * R); temp.set(T, saved * R); hrr[saved] = Q
      px.set(x, saved * N); py.set(y, saved * N); state.set(st, saved * N)
      saved++
    }
    if (n === steps || (endAt >= 0 && t >= endAt)) break // nothing happens after the last picture, so it shows the final numbers

    // --- Fire
    Q = Math.min(cap, alpha * t * t, held)
    // Ceiling-jet temperature rise (Alpert) at a detector and at a sprinkler
    const jet = (r: number) => (r > 0.18 * H ? (5.38 * (Q / r) ** (2 / 3)) / H : (16.9 * Q ** (2 / 3)) / H ** (5 / 3))
    if (S.alarm && sum.detected === null && jet(5) > 10) sum.detected = t
    if (S.sprinklers && sum.sprinkler === null && jet(2.3) > 48 + 15) {
      sum.sprinkler = t
      held = Q // held at this size, not put out
      sum.detected ??= t // water flowing in the pipe sounds the sprinkler alarm
    }

    // --- Smoke
    feedFire(zones[fr], Q, DT, rooms[fr].area, H)
    const flow = (i: number, j: number, width: number) => {
      const lo = z[i], hi = Math.min(SOFFIT, j < 0 ? SOFFIT : z[j])
      const d = hi - lo
      if (d <= 0) return
      const Ti = T[i] + 273
      const q = Math.max(0.02, (T0 / Ti) * (1 - T0 / Ti))
      const kg = Math.min(0.15 * zones[i].m, (2 / 3) * 0.7 * width * 1.2 * Math.sqrt(2 * G * q) * d ** 1.5 * DT)
      const f = kg / zones[i].m
      for (const k of ['m', 'E', 'soot', 'co'] as const) {
        const a = zones[i][k] * f
        zones[i][k] -= a
        if (j >= 0) zones[j][k] += a
      }
      if (j >= 0) {
        zones[j].m += 0.3 * kg // clean air mixed in as the smoke spills up into the next room
        if (smokeAt[j] < 0) {
          smokeAt[j] = t
          const door = model.doors.find((q2) => (q2.a === i && q2.b === j) || (q2.a === j && q2.b === i))!
          from[j] = nearestIn(g, j, door.x, door.y)
        }
      }
    }
    for (const d of model.doors) { flow(d.a, d.b, d.width); flow(d.b, d.a, d.width) }
    for (let i = 0; i < R; i++) {
      const q = zones[i]
      if (exitWidth[i]) flow(i, -1, exitWidth[i])
      if (q.m > 0) {
        const depth = H - z[i]
        q.E = Math.max(0, q.E - 0.03 * (rooms[i].area + rooms[i].perimeter * depth) * (zoneTemp(q) - T0) * DT) // heat into ceiling and walls
        const over = zoneVolume(q) / (rooms[i].area * (H - 0.2))
        if (over > 1) for (const k of ['m', 'E', 'soot', 'co'] as const) q[k] /= over // excess leaks away through gaps
      }
      z[i] = layerHeight(q, rooms[i].area, H); V[i] = visibility(q); T[i] = zoneTemp(q) - 273
    }
    if (smokeAt[fr] < 0) smokeAt[fr] = 0
    const bad = (i: number) => z[i] < HEAD + 0.2 && (V[i] < 5 || T[i] > 60)
    if (sum.exitLost === null && exits.some((e) => bad(room[e.cells[0]]))) sum.exitLost = t

    // --- Routes, refreshed as smoke spreads and queues build
    if (n % 16 === 0 && exits.length) {
      const src: number[] = [], head: number[] = []
      exits.forEach((e, k) => e.cells.forEach((c) => { src.push(c); head.push((queue[k] / flowRate(e)) * 1.2) }))
      const danger = 1 + Math.sqrt(Q) / 40, smoky = rooms.map((_, i) => (bad(i) ? 4 : 1))
      // Worked out only once somebody walks. Until then nobody needs a route.
      route = () => {
        for (let i = 0; i < cost.length; i++) if (inside[i]) cost[i] = smoky[room[i]] ?? 1
        const x0 = Math.max(0, Math.floor((input.fire.x - danger) / cell)), x1 = Math.min(w - 1, Math.ceil((input.fire.x + danger) / cell))
        for (let b = Math.max(0, Math.floor((input.fire.y - danger) / cell)); b <= Math.min(g.h - 1, Math.ceil((input.fire.y + danger) / cell)); b++) for (let a = x0; a <= x1; a++) {
          const i = b * w + a
          if (Math.hypot(cx(g, i) - input.fire.x, cy(g, i) - input.fire.y) < danger) cost[i] *= 60
        }
        return walk(g, src, head, cost, open)
      }
    }
    queue.fill(0)

    // --- People
    begin.fill(0)
    for (let p = 0; p < N; p++) if (st[p] < 2) begin[(at[p] = key(x[p], y[p])) + 1]++
    for (let k = 0; k < squares; k++) { begin[k + 1] += begin[k]; fill[k] = begin[k] }
    for (let p = 0; p < N; p++) if (st[p] < 2) who[fill[at[p]]++] = p
    exits.forEach((e, k) => { tokens[k] = Math.min(1.5, tokens[k] + flowRate(e) * DT) })
    for (let p = 0; p < N; p++) {
      if (st[p] >= 2) continue
      const here = Math.floor(y[p] / cell) * w + Math.floor(x[p] / cell), r = room[here]
      const inSmoke = z[r] < HEAD
      if (inSmoke) {
        const q = zones[r]
        const ppm = ((q.co / Math.max(1e-6, zoneVolume(q))) / 1.165) * 1e6
        dose[p] += ((ppm / 35000) + (T[r] > 40 ? T[r] ** 3.4 / 5e7 : 0)) * (DT / 60)
        if (dose[p] >= 0.3) { st[p] = 3; sum.overcome++; done++; continue }
      }
      if (start[p] > 1e8) {
        // Without an alarm, people react only when they see the fire or smoke, or hear of it late.
        if (sum.detected !== null) start[p] = t + 5 + delay[p]
        else if (smokeAt[r] >= 0 && H - z[r] > 0.25 && Q > 15) start[p] = t + delay[p] * 0.7
        else if (t > 210) start[p] = t + delay[p]
      }
      if (t < start[p] || !exits.length) continue
      st[p] = 1

      const ex = exitOf[here]
      if (ex >= 0) {
        queue[ex]++
        if (tokens[ex] >= 1) { tokens[ex]--; st[p] = 2; sum.out++; done++; if (done === N) sum.clear = t }
        continue
      }
      if (route) { field = route(); route = null; onward.fill(0) }
      const aim = steer(x[p], y[p])
      if (!aim) continue
      const bx = aim.x, by = aim.y
      // Crowding slows people and pushes them apart
      let ahead = 0, sx = 0, sy = 0
      const mx = x[p], my = y[p], mine = at[p]
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = mine + b * cols + a, k = begin[c], z1 = begin[c + 1]; k < z1; k++) {
        const q = who[k]
        if (q === p) continue
        const ox = x[q] - mx, oy = y[q] - my, dd = ox * ox + oy * oy
        if (dd > 1) continue
        const d = Math.sqrt(dd)
        if (ox * bx + oy * by > 0) ahead++
        if (d < 0.45) { const f = (0.45 - d) / (d + 0.05); sx -= ox * f; sy -= oy * f }
      }
      queueNear(ahead, here)
      let v = pace[p] * Math.max(0.12, 1 - 0.27 * Math.max(0, ahead / 1.57 - 0.5))
      if (inSmoke) v *= Math.max(0.15, 1 - 0.081 * (3 / Math.max(0.2, V[r]))) // slower as smoke thickens (Frantzich and Nilsson)
      const free = (ax: number, ay: number) => inside[Math.floor(ay / cell) * w + Math.floor(ax / cell)] === 1
      // Walk cell by cell. One long stride can overshoot beside a doorway and bounce there forever.
      let left = v * DT
      for (let k = 0; k < 6 && left > 1e-4; k++) {
        const to = k ? steer(x[p], y[p]) : aim
        if (!to) break
        const d = Math.min(left, to.d)
        x[p] += to.x * d; y[p] += to.y * d
        left -= Math.max(d, 1e-3)
        if (exitOf[Math.floor(y[p] / cell) * w + Math.floor(x[p] / cell)] >= 0) break
      }
      // Rounded first, as it will be stored. Otherwise a spot just short of a wall can round into it.
      const nx = Math.fround(x[p] + sx * 0.3), ny = Math.fround(y[p] + sy * 0.3)
      if (free(nx, ny)) { x[p] = nx; y[p] = ny }
    }
    if (done === N && endAt < 0) endAt = t + 8
  }
  /** Direction and distance to the centre of the neighbouring cell with the cheapest way out */
  function steer(ax: number, ay: number) {
    const hx = Math.floor(ax / cell), hy = Math.floor(ay / cell)
    let to = onward[hy * w + hx] - 1, best = field[hy * w + hx]
    if (best === Infinity || to === -2) return null
    if (to < 0) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const j = (hy + dy) * w + hx + dx
      if (!inside[j] || (dx && dy && (!inside[hy * w + hx + dx] || !inside[(hy + dy) * w + hx]))) continue
      if (field[j] < best) { best = field[j]; to = j }
    }
    onward[hy * w + hx] = to < 0 ? -1 : to + 1 // 0 means not worked out yet
    if (to < 0) return null
    const ox = cx(g, to) - ax, oy = cy(g, to) - ay, d = Math.hypot(ox, oy) || 1e-6
    return { x: ox / d, y: oy / d, d }
  }
  function queueNear(ahead: number, here: number) {
    // People stuck in a crowd just short of an exit count towards its queue
    if (ahead >= 3 && queueOf[here] >= 0) queue[queueOf[here]]++
  }

  sum.inside = N - sum.out - sum.overcome
  if (sum.overcome || sum.inside) sum.clear = null

  const arrival = new Float32Array(rec ? inside.length : 0).fill(1e9)
  if (rec) for (let i = 0; i < inside.length; i++) if (inside[i] && smokeAt[room[i]] >= 0) {
    const f = from[room[i]]
    arrival[i] = smokeAt[room[i]] + Math.hypot(cx(g, i) - cx(g, f), cy(g, i) - cy(g, f)) / 0.6
  }
  return {
    frames: saved, nPeople: N, nRooms: R, hrr: hrr.slice(0, saved), arrival, summary: sum, fire: { ...input.fire, room: fr },
    layer: layer.slice(0, saved * R), vis: vis.slice(0, saved * R), temp: temp.slice(0, saved * R),
    px: px.slice(0, saved * N), py: py.slice(0, saved * N), state: state.slice(0, saved * N),
  }
}

function nearestIn(g: Grid, r: number, x: number, y: number) {
  let best = 0, d = Infinity
  for (let i = 0; i < g.room.length; i++) if (g.room[i] === r) {
    const q = (cx(g, i) - x) ** 2 + (cy(g, i) - y) ** 2
    if (q < d) { d = q; best = i }
  }
  return best
}

export interface Burn { result: Result; runs: Summary[] }

/** The same fire with different people each time, and a recording of the worst run. */
export function burn(input: Omit<SimInput, 'seed' | 'record'>, repeats = 4): Burn {
  const runs = Array.from({ length: repeats + 1 }, (_, k) => simulate({ ...input, seed: k + 1, record: false }).summary)
  return { result: simulate({ ...input, seed: worstRun(runs) + 1, record: true }), runs }
}

/** The run in which most people did not get out, then the one with most collapsed, then the slowest to empty. It is the one counted and the one shown. */
export function worstRun(runs: Summary[]) {
  const bad = (r: Summary) => (r.people - r.out) * 1e9 + r.overcome * 1e4 + (r.clear ?? 1e3)
  return runs.reduce((w, r, k) => (bad(r) > bad(runs[w]) ? k : w), 0)
}
