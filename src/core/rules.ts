// Checks a model against the Building Code of Pakistan, Fire Safety Provisions 2016 (new buildings),
// and proposes a fix for each problem. Clause numbers refer to that document.
import { cx, cy, doorAt, walk, wallSites } from './geometry'
import type { Equipment, EquipmentType, Exit, Finding, Grid, Model, Patch, Room, Settings, Use } from './types'

export const USES: Record<Use, string> = { shop: 'Shop or mall', office: 'Office', school: 'School', apartment: 'Apartments', factory: 'Factory' }

const FT2 = 0.09290304
/** Table 10.10.2.1, m² per person */
const loadFactor = (s: Settings) =>
  s.use === 'shop' ? (s.floor === 'ground' ? 2.8 : 5.6) : { office: 9.3, school: 1.9, apartment: 18.6, factory: 9.3 }[s.use]
/** Table 10.11.1, metres. The note allows 50% more when fully sprinklered. */
export const travelLimit = (s: Settings) => (s.use === 'factory' ? 45 : 30) * (s.sprinklers ? 1.5 : 1)
/** 10.10.4.1, metres of width per person */
const perPerson = (e: Exit) => (e.kind === 'stair' ? 0.0076 : 0.005)
const minStair = 1.5 // 10.16.5(6); (4) for schools
const minDoor = 0.81 // 10.9.1.4.2
const minTread = (s: Settings) => (s.use === 'apartment' ? 0.25 : 0.3) // 10.16.6
const maxRiser = (s: Settings) => (s.use === 'apartment' ? 190 : 150) // 10.16.8
const extinguisherReach = 22.9 // 9.6.3.2.1.2.2
/** Table 9.6.3.2.1.1 for a 2-A unit: ordinary hazard 1,500 ft² per A, light hazard 3,000 ft² per A */
const extinguisherArea = (s: Settings) => (s.use === 'shop' || s.use === 'factory' ? 3000 : 6000) * FT2

export const people = (m: Model, s: Settings) => s.people ?? Math.max(1, Math.ceil(m.area / loadFactor(s)))
export const usable = (m: Model) => m.exits.filter((e) => e.open && e.cells.length)
/** Stairs matter even on the ground-floor drawing, but only count as exits above it. */
const stairs = (m: Model) => m.exits.filter((e) => e.kind === 'stair' && !e.added)

const travelCache = new WeakMap<Uint8Array, Map<string, Float32Array>>()
/** Metres' walk from every spot to the nearest exit. The last few are kept, because one check asks for the same one several times. */
export function travelMap(m: Model): Float32Array {
  const g = m.grid, from = usable(m).flatMap((e) => e.cells), key = from.join(), kept = travelCache.get(g.inside) ?? new Map<string, Float32Array>()
  travelCache.set(g.inside, kept)
  let d = kept.get(key)
  if (!d) {
    if (kept.size >= 6) kept.delete(kept.keys().next().value!)
    kept.set(key, d = walk(g, from))
  }
  return d
}

function farthest(m: Model, d: Float32Array) {
  let max = 0, at = -1
  for (let i = 0; i < d.length; i++) if (m.grid.inside[i] && d[i] > max) { max = d[i]; at = i }
  return { max, at }
}

/** Evenly spread wall positions with their walking distances, reused between checks on one model. */
interface Spot { i: number; x: number; y: number; d: Float32Array }
const spotCache = new WeakMap<Uint8Array, Spot[]>()
function spots(m: Model): Spot[] {
  const g = m.grid
  const hit = spotCache.get(g.inside)
  if (hit) return hit
  const wallside: number[] = []
  for (let i = 0; i < g.inside.length; i++) if (g.inside[i] && (g.wall[i - 1] || g.wall[i + 1] || g.wall[i - g.w] || g.wall[i + g.w])) wallside.push(i)
  // Farthest-point sampling: each new spot is the one least served so far.
  const near = new Float32Array(g.inside.length).fill(1e9)
  const out: Spot[] = []
  let next = wallside[0]
  const most = Math.max(36, Math.ceil(m.area / 150))
  while (out.length < most && next !== undefined) {
    const d = walk(g, [next])
    out.push({ i: next, x: cx(g, next), y: cy(g, next), d })
    let far = 2.5
    next = undefined as unknown as number
    for (const i of wallside) {
      near[i] = Math.min(near[i], d[i])
      if (near[i] > far) { far = near[i]; next = i }
    }
  }
  spotCache.set(g.inside, out)
  return out
}

/** Smallest set of wall spots so every point is within `reach` metres' walk. */
function cover(m: Model, reach: number, min: number): Spot[] {
  const all = spots(m), g = m.grid
  // Of equally good spots, take the one on the way out, not one deep in a bedroom.
  const out = travelMap(m), near = (s: Spot) => (out[s.i] >= 0 ? out[s.i] : Infinity)
  const open: number[] = []
  for (let i = 0; i < g.inside.length; i += 3) if (g.inside[i]) open.push(i)
  let left = open
  const chosen: Spot[] = []
  while (left.length && chosen.length < all.length) {
    let best: Spot | null = null, gain = 0
    for (const s of all) {
      if (chosen.includes(s)) continue
      let n = 0
      for (const i of left) if (s.d[i] <= reach) n++
      if (n > gain || (best && n === gain && near(s) < near(best))) { gain = n; best = s }
    }
    if (!best) break
    chosen.push(best)
    left = left.filter((i) => best!.d[i] > reach)
  }
  while (chosen.length < min && chosen.length < all.length) {
    // Extra units go where the walk to the nearest one is longest.
    const s = all.filter((a) => !chosen.includes(a)).sort((a, b) => Math.min(...chosen.map((c) => c.d[b.i])) - Math.min(...chosen.map((c) => c.d[a.i])))[0]
    chosen.push(s)
  }
  return chosen
}

function gridPoints(g: Grid, rooms: Model['rooms'], step: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (const r of rooms) {
    if (r.area < 1.5) continue
    let x0 = Infinity, x1 = 0, y0 = Infinity, y1 = 0
    for (let i = 0; i < g.room.length; i++) if (g.room[i] === r.id) {
      const x = cx(g, i), y = cy(g, i)
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    const nx = Math.max(1, Math.ceil((x1 - x0) / step)), ny = Math.max(1, Math.ceil((y1 - y0) / step))
    let placed = 0
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) {
      const x = x0 + ((a + 0.5) * (x1 - x0)) / nx, y = y0 + ((b + 0.5) * (y1 - y0)) / ny
      if (g.room[Math.floor(y / g.cell) * g.w + Math.floor(x / g.cell)] === r.id) { out.push({ x, y }); placed++ }
    }
    if (!placed) out.push({ x: r.x, y: r.y })
  }
  return out
}

/** A room at the end of the route, such as a bedroom with its own bathroom, could be locked, so an exit should not be reached through it (10.12.5.1). */
export function isPrivate(m: Model, r: Room) {
  if (r.area >= m.area / 2) return false
  const next = (id: number) => m.doors.filter((q) => q.a === id || q.b === id).map((q) => (q.a === id ? q.b : q.a))
  const beside = next(r.id), deadEnds = beside.filter((id) => next(id).length === 1).length
  return beside.length === 1 || (beside.length - deadEnds === 1 && deadEnds <= 2)
}

/** Places along the outside wall where an exit could go, each with the walk to it. Kept, because the walks are slow to work out. */
interface Site { exit: Exit; d: Float32Array; shut: boolean }
const siteCache = new WeakMap<Uint8Array, Map<number, Site[]>>()
function sitesFor(m: Model, width: number): Site[] {
  const g = m.grid, byWidth = siteCache.get(g.inside) ?? new Map<number, Site[]>()
  siteCache.set(g.inside, byWidth)
  let all = byWidth.get(width)
  if (!all) {
    all = []
    const step = Math.max(1.5, Math.sqrt(m.area) / 10)
    for (const site of wallSites(g)) {
      const e = doorAt(g, site, width, 'N0')
      if (!e || all.some((p) => Math.hypot(p.exit.x - e.x, p.exit.y - e.y) < step)) continue
      const room = m.rooms[g.room[site.i]]
      if (room.area < Math.min(8, m.area * 0.04)) continue // not through a cupboard or toilet
      if (stairs(m).some((q) => q.cells.includes(site.i))) continue
      all.push({ exit: e, d: walk(g, e.cells), shut: isPrivate(m, room) })
    }
    byWidth.set(width, all)
  }
  return all.filter(({ exit: e }) => !m.exits.some((q) => Math.hypot(q.x - e.x, q.y - e.y) < width))
}
const added = (m: Model) => m.exits.filter((e) => e.added).length

/** The fewest new exits that bring everyone within `limit` metres' walk. `left` is the floor no exit on an outside wall can serve. */
function planExits(m: Model, s: Settings, width: number, limit: number): { exits: Exit[]; left: number; through: Room[] } {
  const g = m.grid, now = travelMap(m), sites = sitesFor(m, width), have = usable(m), chosen: Site[] = [], far: number[] = []
  const stride = g.inside.length > 40000 ? 5 : 2
  for (let i = 0; i < now.length; i += stride) if (g.inside[i] && now[i] > limit && now[i] < Infinity) far.push(i)
  let left = far
  // Off a shared space if at all possible: a room at the end of the route could be locked.
  for (const shut of [false, true]) while (left.length && chosen.length < 20) {
    let best: Site | null = null, most = 0
    for (const q of sites) if (q.shut === shut && !chosen.includes(q)) {
      let n = 0
      for (const i of left) if (q.d[i] <= limit) n++
      const clear = Math.min(1, ...[...have, ...chosen.map((c) => c.exit)].map((e) => Math.hypot(e.x - q.exit.x, e.y - q.exit.y) / 20))
      const score = n * (1 + clear / 10) // of two about as good, the one farther from the other exits
      if (n && score > most) { most = score; best = q }
    }
    if (!best) break
    chosen.push(best)
    left = left.filter((i) => best!.d[i] > limit)
  }
  // An early choice can turn out not to be needed once the later ones are in.
  for (const q of [...chosen]) {
    const rest = chosen.filter((c) => c !== q)
    if (!far.some((i) => q.d[i] <= limit && rest.every((c) => c.d[i] > limit))) chosen.splice(chosen.indexOf(q), 1)
  }
  const first = added(m) + 1
  return {
    exits: chosen.map((q, k) => ({ ...q.exit, id: `N${first + k}`, ...(s.floor === 'upper' && { kind: 'stair' as const }) })),
    left: left.length * stride * g.cell * g.cell, through: chosen.filter((q) => q.shut).map((q) => m.rooms[g.room[q.exit.cells[0]]]),
  }
}

/** Best place for one more exit: shortest worst-case walk, far from other exits, and off a shared space. */
function suggestExit(m: Model, s: Settings, width: number): Exit | null {
  const g = m.grid, have = usable(m), now = have.length ? travelMap(m) : null
  const need = separationNeeded(m, s)
  let best: Exit | null = null, bestScore = Infinity
  for (const { exit: e, d, shut } of sitesFor(m, width)) {
    let max = 0
    for (let i = 0; i < d.length; i++) if (g.inside[i]) {
      const v = now ? Math.min(now[i], d[i]) : d[i]
      if (v > max && v < Infinity) max = v
    }
    const apart = have.length ? Math.max(...have.map((h) => Math.hypot(h.x - e.x, h.y - e.y))) : need
    const score = max + Math.max(0, need - apart) * 3 + (shut ? 100 : 0)
    if (score < bestScore) { bestScore = score; best = e }
  }
  return best && { ...best, id: `N${added(m) + 1}`, ...(s.floor === 'upper' && { kind: 'stair' as const }) }
}

/** 10.12.4.2 and 10.12.4.3 */
function separationNeeded(m: Model, s: Settings) {
  const g = m.grid
  let x0 = Infinity, x1 = 0, y0 = Infinity, y1 = 0
  for (let i = 0; i < g.inside.length; i++) if (g.inside[i]) {
    const x = cx(g, i), y = cy(g, i)
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  return Math.hypot(x1 - x0, y1 - y0) * (s.sprinklers ? 1 / 3 : 1 / 2)
}

const mm = (v: number) => `${(Math.round(v * 100) * 10).toLocaleString('en')} mm`
const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

export function check(m: Model, s: Settings): Finding[] {
  const out: Finding[] = []
  const g = m.grid
  const load = people(m, s)
  const exits = usable(m)
  const noun = s.floor === 'upper' ? 'stair' : 'exit'
  /** A plan only gives widths to within a couple of pixels. */
  const slack = Math.max(0.02, 2 * g.mPerPx)

  const sprinklerPatch = (): Patch => ({ sprinklers: true, addEquipment: gridPoints(g, m.rooms, 3.5).map((p) => ({ type: 'sprinkler' as const, ...p })) })

  // --- Number of exits
  const required = load > 1000 ? 4 : load > 500 ? 3 : 2
  const width = Math.max(s.floor === 'upper' ? minStair : 1.2, 0)
  if (exits.length < required) {
    const e = suggestExit(m, s, width)
    out.push({
      id: 'count', level: 'critical', clause: exits.length < 2 ? '10.11.2' : '10.11.3',
      title: `${exits.length ? `Only ${plural(exits.length, noun)}` : `No ${noun}s`}; ${required} needed`,
      detail: `${plural(load, 'person', 'people')} on this floor need at least ${required} separate ways out, in case fire blocks one.`,
      at: e ?? undefined,
      fix: e ? { label: s.floor === 'upper' ? 'Add an outside stair here' : 'Add an exit here', patch: { addExits: [e] } } : undefined,
    })
  } else out.push({ id: 'count', level: 'ok', clause: '10.11.2', title: `${plural(exits.length, noun)} for ${load} people`, detail: `At least ${required} are needed.` })

  // --- Capacity, and capacity with the best exit lost
  if (exits.length) {
    const cap = exits.map((e) => Math.floor(e.width / perPerson(e)))
    const total = cap.reduce((a, b) => a + b, 0), left = total - Math.max(...cap)
    const short = total < load, brittle = exits.length > 1 && left < load / 2
    if (short || brittle) {
      const share = Math.max(load / exits.length, brittle ? load / 2 / (exits.length - 1) : 0)
      const widen = exits.map((e) => ({ id: e.id, width: Math.ceil(share * perPerson(e) * 10) / 10 })).filter((w) => w.width > exits.find((e) => e.id === w.id)!.width)
      out.push({
        id: 'capacity', level: 'critical', clause: short ? '10.10.4.1' : '10.10.3',
        title: short ? `Exits too narrow for ${load} people` : 'Not enough room to get out if one exit is blocked',
        detail: short ? `Together the exits have room for only ${total}.` : `If fire blocks the biggest exit, the others have room for ${left} people. They need room for at least ${Math.ceil(load / 2)}.`,
        fix: widen.length ? { label: `Widen ${widen.map((w) => `${w.id} to ${mm(w.width)}`).join(', ')}`, patch: { widen } } : undefined,
      })
    } else out.push({ id: 'capacity', level: 'ok', clause: '10.10.4.1', title: `The exits have room for ${total} people`, detail: `${load} people are expected. If the biggest exit is blocked, the others still have room for ${left}.` })
  }

  // --- Walking distance
  if (exits.length) {
    const d = travelMap(m)
    let cutOff = 0
    for (let i = 0; i < d.length; i++) if (g.inside[i] && d[i] === Infinity) cutOff += g.cell * g.cell
    const far = farthest(m, d.map((v) => (v === Infinity ? 0 : v)))
    const limit = travelLimit(s)
    if (cutOff > 2) out.push({
      id: 'cutoff', level: 'unknown', clause: '10.12.1.1', title: `${Math.round(cutOff)} m² with no way to an exit`,
      detail: 'We found no way out of this area. The drawing may be missing a doorway, or we took one for a wall. If so, press Correct it at the top and erase the wall there.',
      at: (() => { const i = d.findIndex((v, k) => g.inside[k] === 1 && v === Infinity); return { x: cx(g, i), y: cy(g, i) } })(),
    })
    const at = { x: cx(g, far.at), y: cy(g, far.at) }
    if (far.max > limit) {
      // Sprinklers allow a longer walk, which can save building several stairs.
      const plain = planExits(m, s, width, limit), wet = s.sprinklers ? null : planExits(m, { ...s, sprinklers: true }, width, travelLimit({ ...s, sprinklers: true }))
      const spray = !!wet && (plain.exits.length - wet.exits.length >= 2 || wet.left < plain.left - 2)
      const { exits: extra, left, through } = spray ? wet! : plain
      const one = s.floor === 'upper' ? 'an outside stair' : 'an exit', many = s.floor === 'upper' ? 'outside stairs' : 'exits'
      const names = [...new Set(through.map((q) => q.name))]
      const adds = [spray && 'sprinklers', extra.length && (extra.length === 1 ? one : `${extra.length} ${many}`)].filter(Boolean).join(' and ')
      out.push({
        id: 'travel', level: 'critical', clause: 'Table 10.11.1', title: `${far.max.toFixed(0)} m walk to the nearest ${noun}`,
        detail: [`Nobody should be more than ${limit} m from ${s.floor === 'upper' ? 'a stair' : 'an exit'}${s.sprinklers ? ' in a building with sprinklers' : ''}. The red ring is the farthest spot, and the red line is the walk from there.`,
          spray && `With sprinklers the limit is ${travelLimit({ ...s, sprinklers: true })} m, so you need fewer new ${many}.`,
          left > 2 && `About ${Math.round(left).toLocaleString('en')} m² is in the middle of the building, too far from the outside walls for a new ${noun} to help. An architect has to plan a protected ${s.floor === 'upper' ? 'stair' : 'passage to the outside'} there.`,
          names.length && `People would walk through ${names.join(', ')} to reach a new ${noun}, so ${names.length === 1 ? 'that room' : 'those rooms'} must never be locked.`].filter(Boolean).join(' '), at,
        fix: adds ? { label: `Add ${adds}`, patch: { ...(spray && sprinklerPatch()), ...(extra.length && { addExits: extra }) } } : undefined,
      })
    } else out.push({ id: 'travel', level: 'ok', clause: 'Table 10.11.1', title: `Longest walk to an exit is ${far.max.toFixed(0)} m`, detail: `Up to ${limit} m is allowed.`, at })
  }

  // --- Exits far enough apart
  if (exits.length >= 2) {
    let apart = 0
    exits.forEach((a, i) => exits.slice(i + 1).forEach((b) => { apart = Math.max(apart, Math.hypot(a.x - b.x, a.y - b.y)) }))
    const need = separationNeeded(m, s)
    if (apart < need) {
      const e = suggestExit(m, s, width)
      out.push({
        id: 'apart', level: 'fix', clause: s.sprinklers ? '10.12.4.3' : '10.12.4.2', title: `Exits are only ${apart.toFixed(0)} m apart`,
        detail: `Two of them must be at least ${need.toFixed(0)} m apart, so one fire cannot block both.`,
        fix: e ? { label: `Add ${s.floor === 'upper' ? 'a stair' : 'an exit'} on the far side`, patch: { addExits: [e] } } : undefined,
      })
    } else out.push({ id: 'apart', level: 'ok', clause: '10.12.4.2', title: `Exits are ${apart.toFixed(0)} m apart`, detail: `At least ${need.toFixed(0)} m is needed.` })
  }

  // --- Stairs
  for (const st of stairs(m)) {
    const issues: string[] = []
    const patch: Patch = {}
    if (st.width < minStair - slack) { issues.push(`${mm(st.width)} wide, needs ${mm(minStair)}`); patch.widen = [{ id: st.id, width: minStair }] }
    const tread = minTread(s)
    if (st.tread !== undefined && st.tread < tread - Math.max(0.01, slack / 2)) { issues.push(`steps ${Math.round(st.tread * 1000)} mm deep, need ${tread * 1000} mm`); patch.tread = [{ id: st.id, tread }] }
    if (s.riser && s.riser > maxRiser(s)) { issues.push(`steps ${s.riser} mm high, limit ${maxRiser(s)} mm`); patch.riser = maxRiser(s) }
    if (st.risers && st.risers > 15) issues.push(`about ${st.risers} steps in one flight, limit 15`)
    out.push(issues.length
      ? {
          id: `stair-${st.id}`, level: st.width < minStair - slack ? 'critical' : 'fix', clause: '10.16.5 to 10.16.8', title: `Stair ${st.id} is not safe enough`,
          detail: `${cap(issues.join('; '))}.`, at: st, fix: patch.widen || patch.tread || patch.riser ? { label: `Fix stair ${st.id}`, patch } : undefined,
        }
      : { id: `stair-${st.id}`, level: 'ok', clause: '10.16.5', title: `Stair ${st.id} is ${mm(st.width)} wide`, detail: `At least ${mm(minStair)} is needed.`, at: st })
  }
  if (stairs(m).length && !s.riser) out.push({ id: 'riser', level: 'unknown', clause: '10.16.8', title: 'How high are the stair steps?', detail: `The drawing does not say. Measure one and type it in under We assumed. Up to ${maxRiser(s)} mm is allowed.` })
  if (s.storeys > 1 && !stairs(m).length) out.push({ id: 'nostair', level: 'unknown', clause: '10.16', title: 'No stairs found on the drawing', detail: 'If there is one, press Correct it at the top and mark it with the Stair tool.' })

  // --- Doors
  const narrow = m.doors.filter((d) => d.width < minDoor - slack && m.rooms[d.a].area > 3 && m.rooms[d.b].area > 3)
  const tight = exits.filter((e) => e.kind === 'door' && e.width < minDoor - slack)
  if (narrow.length + tight.length) out.push({
    id: 'doors', level: 'fix', clause: '10.9.1.4.2', title: `${plural(narrow.length + tight.length, 'door')} too narrow`,
    detail: `Doors on the way out must be at least ${mm(minDoor)} wide. The narrowest one here is ${mm(Math.min(...[...narrow, ...tight].map((d) => d.width)))}.`,
    at: [...tight, ...narrow][0],
    fix: { label: 'Widen to 900 mm', patch: { minDoor: narrow.length ? 0.9 : undefined, widen: tight.map((e) => ({ id: e.id, width: 0.9 })) } },
  })

  // --- Equipment
  const has = (t: EquipmentType) => m.equipment.filter((e) => e.type === t)
  const cells = (list: { x: number; y: number }[]) => list.map((e) => Math.floor(e.y / g.cell) * g.w + Math.floor(e.x / g.cell))
  const reachOk = (list: Equipment[], reach: number) => {
    if (!list.length) return false
    const d = walk(g, cells(list))
    for (let i = 0; i < d.length; i++) if (g.inside[i] && d[i] !== Infinity && d[i] > reach + g.cell) return false
    return true
  }
  const units = Math.max(1, Math.ceil(m.area / extinguisherArea(s)))
  const ext = has('extinguisher')
  if (ext.length < units || !reachOk(ext, extinguisherReach)) {
    const place = cover(m, extinguisherReach, units)
    out.push({
      id: 'ext', level: 'fix', clause: '9.6.3.2.1.2', title: `Fire extinguishers: ${place.length} needed`,
      detail: `Everyone must be able to reach one within ${extinguisherReach} m. Buy ones marked 2-A or higher.`,
      fix: { label: `Add ${place.length} ${place.length === 1 ? 'extinguisher' : 'extinguishers'}`, patch: { addEquipment: place.map((p) => ({ type: 'extinguisher' as const, x: p.x, y: p.y })) } },
    })
  } else out.push({ id: 'ext', level: 'ok', clause: '9.6.3.2.1.2', title: `${plural(ext.length, 'fire extinguisher')} in reach`, detail: `There is one within ${extinguisherReach} m of everywhere.` })

  const beside = (e: Exit) => {
    const c = e.cells[Math.floor(e.cells.length / 2)]
    return { x: cx(g, c), y: cy(g, c) }
  }
  const missing = (t: EquipmentType, within: number) => exits.filter((e) => !has(t).some((q) => Math.hypot(q.x - beside(e).x, q.y - beside(e).y) <= within))
  if (exits.length && missing('sign', 1.5).length) out.push({
    id: 'sign', level: 'fix', clause: '10.15.1.1', title: `Exit signs: ${missing('sign', 1.5).length} needed`, detail: 'Every exit needs a lit sign, so people can find it in smoke.',
    fix: { label: 'Add exit signs', patch: { addEquipment: missing('sign', 1.5).map((e) => ({ type: 'sign' as const, ...beside(e) })) } },
  })
  else if (exits.length) out.push({ id: 'sign', level: 'ok', clause: '10.15.1.1', title: 'Every exit has a sign', detail: 'One at each exit.' })

  const wantLight = [...exits.map(beside), ...stairs(m).map((e) => ({ x: e.x, y: e.y })), ...m.doors.map((d) => ({ x: d.x, y: d.y })), ...ext]
    .filter((p) => !has('light').some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= 2))
  if (wantLight.length) {
    const add: { x: number; y: number }[] = []
    for (const p of wantLight) if (!add.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= 2)) add.push(p)
    out.push({
      id: 'light', level: 'fix', clause: '10.14.1.5', title: `Emergency lights: ${add.length} needed`,
      detail: 'Lights that stay on for 90 minutes when the power fails. They go near exits, stairs, doorways on the way out and fire equipment.',
      fix: { label: `Add ${add.length} ${add.length === 1 ? 'light' : 'lights'}`, patch: { addEquipment: add.map((p) => ({ type: 'light' as const, x: p.x, y: p.y })) } },
    })
  } else out.push({ id: 'light', level: 'ok', clause: '10.14.1.5', title: 'Emergency lights cover the way out', detail: 'Have their brightness checked on site. It must be at least 10 lux.' })

  // --- Alarm
  const gross = m.area * s.storeys
  const above = load * (s.storeys - 1)
  const alarm: Record<Use, [boolean, string]> = {
    shop: [gross > 2800 || s.storeys > 3, '9.7.2.21'],
    office: [s.storeys >= 3 || above >= 50 || load * s.storeys >= 300, '9.7.2.23'],
    school: [gross > 93, '9.7.2.3'],
    apartment: [s.storeys >= 4, '9.7.2.15'],
    factory: [load * s.storeys >= 100 || above >= 25, '9.7.2.25'],
  }
  const highRise = s.storeys * s.height > 18
  const [needAlarm, alarmClause] = highRise ? [true, '9.7.2.27'] as const : alarm[s.use]
  const detectors = () => gridPoints(g, m.rooms, 9).map((p) => ({ type: 'detector' as const, ...p }))
  const alarmPatch = (): Patch => ({ alarm: true, addEquipment: [...detectors(), ...exits.map((e) => ({ type: 'callpoint' as const, ...beside(e) }))] })
  if (!s.alarm) out.push({
    id: 'alarm', level: needAlarm ? 'critical' : 'ok', clause: alarmClause,
    title: needAlarm ? 'A fire alarm is needed' : 'A fire alarm is not required',
    detail: needAlarm ? 'It notices smoke and warns everyone early, so they have more time to leave. We put smoke detectors about 9 m apart. Confirm that distance with the maker.' : 'A building like this may go without one, but it would still warn people sooner.',
    fix: { label: 'Add a fire alarm', patch: alarmPatch() },
  })
  else if (missing('callpoint', 1.5).length) out.push({
    id: 'alarm', level: 'fix', clause: '9.7.3.3.8.4', title: 'An exit has no alarm button', detail: 'Each exit needs a button on the wall, at most 1.5 m away, that sets off the alarm.',
    fix: { label: 'Add alarm buttons', patch: { addEquipment: missing('callpoint', 1.5).map((e) => ({ type: 'callpoint' as const, ...beside(e) })) } },
  })
  else out.push({ id: 'alarm', level: 'ok', clause: alarmClause, title: 'A fire alarm is in place', detail: 'There is an alarm button at every exit.' })

  // --- Sprinklers
  const sprinkler: Record<Use, [boolean, string]> = {
    shop: [s.storeys >= 3 || gross > 1115, '9.3.2.20.1'],
    office: [false, '9.3.2.23.1'],
    school: [(gross > 1120 && s.storeys > 2) || s.storeys >= 4, '9.3.2.6'],
    apartment: [gross > 1120 && s.storeys > 4, '9.3.2.14.1'],
    factory: [s.storeys >= 3 || m.area > 1115 || gross > 2230, '9.3.2.27'],
  }
  const [needSpr, sprClause] = highRise ? [true, '9.3.2.23.1'] as const : sprinkler[s.use]
  if (!s.sprinklers) out.push({
    id: 'sprinkler', level: needSpr ? 'critical' : 'ok', clause: sprClause,
    title: needSpr ? 'Sprinklers are needed' : 'Sprinklers are not required',
    detail: 'Water pipes in the ceiling that spray by themselves right above a fire. ' + (needSpr ? `The code asks for them here because the building ${highRise ? 'is over 18 m tall' : `has ${plural(s.storeys, 'storey')} and ${Math.round(gross).toLocaleString('en')} m² in total`}. The layout shown is only a sketch.` : 'A building like this may go without them, but they would still keep a fire small.'),
    fix: { label: 'Add sprinklers', patch: sprinklerPatch() },
  })
  else out.push({ id: 'sprinkler', level: 'ok', clause: sprClause, title: 'Sprinklers are in place', detail: 'A designer still has to work out the pipes and the water supply.' })

  // --- Things a plan cannot show
  out.push({ id: 'fireproof', level: 'unknown', clause: '10.3.2.1', title: 'Can the walls and stair doors hold back a fire?', detail: 'A drawing cannot show this. Ask the architect for their fire rating.' })

  const rank = { critical: 0, fix: 1, unknown: 2, ok: 3 }
  return out.sort((a, b) => rank[a.level] - rank[b.level])
}

const cap = (t: string) => t[0].toUpperCase() + t.slice(1)

export function applyPatch(m: Model, s: Settings, p: Patch): { model: Model; settings: Settings } {
  const kinds = new Set((p.addEquipment ?? []).map((e) => e.type))
  const exits = m.exits.map((e) => {
    const w = p.widen?.find((q) => q.id === e.id), t = p.tread?.find((q) => q.id === e.id)
    return w || t ? { ...e, width: w ? Math.max(w.width, e.width) : e.width, tread: t ? t.tread : e.tread } : e
  })
  // A recalculated extinguisher layout replaces the old one; everything else adds to what is there.
  const keep = kinds.has('extinguisher') && (p.addEquipment?.length ?? 0) > 1 ? m.equipment.filter((e) => e.type !== 'extinguisher') : m.equipment
  return {
    model: { ...m, doors: p.minDoor ? m.doors.map((d) => ({ ...d, width: Math.max(d.width, p.minDoor!) })) : m.doors, exits: [...exits, ...(p.addExits ?? [])], equipment: [...keep, ...(p.addEquipment ?? [])] },
    settings: { ...s, sprinklers: p.sprinklers ?? s.sprinklers, alarm: p.alarm ?? s.alarm, riser: p.riser ?? s.riser },
  }
}

/** Applies fixes one at a time, re-checking after each because one fix can settle or change another. */
export function fixAll(m: Model, s: Settings): { model: Model; settings: Settings; patches: Patch[] } {
  const patches: Patch[] = [], tried = new Set<string>()
  for (let n = 0; n < 25; n++) {
    // A fix that was made and did not settle its problem would only be made again.
    const open = check(m, s).filter((f) => f.fix && !tried.has(f.id + JSON.stringify(f.fix.patch)) && (f.level === 'critical' || f.level === 'fix'))
    // Required sprinklers allow longer walks, and exits placed for the walk often settle the other exit rules too.
    const next = open.find((f) => f.id === 'sprinkler') ?? open.find((f) => f.id === 'travel') ?? open[0]
    if (!next) break
    tried.add(next.id + JSON.stringify(next.fix!.patch))
    ;({ model: m, settings: s } = applyPatch(m, s, next.fix!.patch))
    patches.push(next.fix!.patch)
  }
  return { model: m, settings: s, patches }
}

export interface Place { at: { x: number; y: number }[]; name?: string; route?: { x: number; y: number }[] }

/** Where on the plan a finding is: the spot itself, or everywhere its fix would put something. */
export function placeOf(f: Finding, m: Model): Place | null {
  const p = f.fix?.patch, only = (q?: { x: number; y: number }) => (q ? [{ x: q.x, y: q.y }] : [])
  if (f.id === 'travel' && f.at) return { at: only(f.at), name: f.level === 'ok' ? 'Longest walk' : 'Worst spot', route: routeOut(m, f.at) }
  if (p?.addExits?.length) return { at: p.addExits.flatMap(only), name: p.addExits.length === 1 ? 'New way out here' : undefined }
  if (p?.minDoor || p?.widen?.length) {
    const wide = new Set(p.widen?.map((w) => w.id)), at = [...m.exits.filter((e) => wide.has(e.id)), ...(p.minDoor ? m.doors.filter((d) => d.width < p.minDoor!) : [])].flatMap(only)
    if (at.length) return { at }
  }
  if (p?.addEquipment?.length) return { at: p.addEquipment.flatMap(only) }
  return f.at ? { at: only(f.at) } : null
}

/** The shortest walk from a spot to its nearest exit, about one point per metre */
function routeOut(m: Model, from: { x: number; y: number }): { x: number; y: number }[] {
  const g = m.grid, d = travelMap(m), out = [{ x: from.x, y: from.y }]
  let i = Math.floor(from.y / g.cell) * g.w + Math.floor(from.x / g.cell), last = d[i]
  for (let n = 0; n < d.length && d[i] > 0 && d[i] < Infinity; n++) {
    let next = i
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) { const j = i + b * g.w + a; if (g.inside[j] && d[j] < d[next]) next = j }
    if (next === i) break
    i = next
    if (last - d[i] >= 1 || d[i] === 0) { out.push({ x: cx(g, i), y: cy(g, i) }); last = d[i] }
  }
  return out
}
