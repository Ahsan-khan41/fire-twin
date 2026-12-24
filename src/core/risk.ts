// Burns every room to find where a fire does the most harm, and measures what each fix changes.
// Runs the same way in the browser and on the server: the caller supplies `run`, usually a pool of workers.
import { cx, cy, doorAt, wallSites } from './geometry'
import { applyPatch, check, fixAll, isPrivate, people } from './rules'
import { worstRun, type FireSize, type SimInput, type Summary } from './sim'
import type { Finding, Model, Patch, Settings } from './types'

export interface Design { model: Model; settings: Settings }
export type Run = (job: Omit<SimInput, 'record'>) => Promise<Summary>

/** The worst of several runs of a fire in one place, each with different people */
export interface Outcome {
  /** People who did not get out: overcome by smoke, or still inside after 8 minutes */
  lost: number
  /** How many of them were overcome by smoke. The rest are still inside, often in a queue. Missing in designs the AI tested before this was kept. */
  down?: number
  /** Seconds until the last person was out in the slowest run, or null if that did not happen in every run */
  clear: number | null
  /** The run these figures come from, so that same run can be shown */
  seed?: number
}
export interface RoomRisk extends Outcome { room: number; x: number; y: number }
export interface RiskMap { rooms: RoomRisk[]; worst: number; average: number }
export interface FixResult extends Outcome { label: string; required: boolean }
export interface Analysis {
  /** Identifies the design this was measured on */
  key: string
  people: number
  before: RiskMap
  after: RiskMap
  /** The deadliest fire as drawn, measured with more runs, and each fix tested alone against it */
  base: Outcome
  fixes: FixResult[]
  /** Fixes the burn cannot measure, such as signs */
  unmeasured: string[]
  /** The fixes behind `after` */
  patches: Patch[]
}

const MAP_RUNS = 3, FIX_RUNS = 5
/** Raised when the figures change meaning, so results saved earlier are measured again */
const MEASURE = 'everyone-2'
/** The one before it. AI designs from then are still good, only their figures need burning again. */
export const OLD_MEASURE = 'everyone'

async function outcome(d: Design, fire: { x: number; y: number }, size: FireSize, runs: number, run: Run): Promise<Outcome> {
  const n = people(d.model, d.settings)
  // The same seeds everywhere, so two designs are compared with the same people in the same places.
  const all = await Promise.all(Array.from({ length: runs }, (_, k) => run({ ...d, people: n, fire, size, seed: k + 1 })))
  const w = worstRun(all)
  return {
    lost: all[w].people - all[w].out,
    down: all[w].overcome,
    clear: all.every((r) => r.clear !== null) ? Math.max(...all.map((r) => r.clear!)) : null,
    seed: w + 1,
  }
}

/** Worse first: more people not out, then more of them collapsed, then slower to empty */
const worse = (a: Outcome, b: Outcome) => b.lost - a.lost || (b.down ?? 0) - (a.down ?? 0) || (b.clear ?? 1e9) - (a.clear ?? 1e9)

export const burnable = (m: Model) => { const r = m.rooms.filter((q) => q.area >= 2); return r.length ? r : m.rooms }

/** `careful` is a room to burn as often as each fix is, so the two can be compared fairly */
export async function mapRisk(d: Design, size: FireSize, run: Run, onRoom?: (r: RoomRisk) => void, careful?: number): Promise<RiskMap> {
  const rooms = await Promise.all(burnable(d.model).map(async ({ id, x, y }) => {
    const r = { room: id, x, y, ...(await outcome(d, { x, y }, size, id === careful ? FIX_RUNS : MAP_RUNS, run)) }
    onRoom?.(r)
    return r
  }))
  return { rooms, worst: [...rooms].sort(worse)[0].room, average: rooms.reduce((s, r) => s + r.lost, 0) / rooms.length }
}

/** The name a fix has in the results, so a problem can be matched with what fixing it achieved */
export const fixName = (f: Finding) => f.fix!.label.replace(/ here$/, '')

/** Only exits, their widths, alarms and sprinklers change a burn. Signs, lights, step depth and inside door widths do not. */
export const measurable = (p: Patch) => !!(p.addExits?.length || p.widen?.length || p.sprinklers || p.alarm)

/** The design as drawn, and the design with the user's fixes, or with every suggested fix if they have not chosen any. */
export function versions(drawn: Design, patches: Patch[]) {
  if (!patches.length) patches = fixAll(drawn.model, drawn.settings).patches
  return { patches, after: patches.reduce((d, p) => applyPatch(d.model, d.settings, p), drawn) }
}

export function analysisKey(drawn: Design, patches: Patch[], size: FireSize, measure = MEASURE) {
  const g = drawn.model.grid
  let h = 2166136261
  const add = (v: number) => { h = Math.imul(h ^ v, 16777619) }
  for (const a of [g.wall, g.inside]) for (let i = 0; i < a.length; i++) add(a[i])
  for (const c of JSON.stringify([g.cell, g.mPerPx, drawn.settings, drawn.model.exits, size, patches, measure], sorted)) add(c.charCodeAt(0))
  return (h >>> 0).toString(16)
}
/** Saving can change the order of an object's fields, which must not make a result look out of date. */
const sorted = (_: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)

/** What was measured on the building as drawn. It stays true whatever fixes are chosen, so it is burned only once. */
export type AsDrawn = Pick<Analysis, 'before' | 'base' | 'fixes' | 'unmeasured'>

export async function analyse(drawn: Design, chosen: Patch[], size: FireSize, run: Run,
  on: { total?: (n: number) => void; room?: (r: RoomRisk) => void; before?: (m: RiskMap) => void } = {}, known?: AsDrawn): Promise<Analysis> {
  const { patches, after } = versions(drawn, chosen)
  const done = (q: AsDrawn, map: RiskMap): Analysis => ({ key: analysisKey(drawn, patches, size), people: people(drawn.model, drawn.settings), before: q.before, after: map, base: q.base, fixes: q.fixes, unmeasured: q.unmeasured, patches })
  if (known) {
    on.total?.((burnable(drawn.model).length - 1) * MAP_RUNS + FIX_RUNS)
    return done(known, await mapRisk(after, size, run, on.room, known.before.worst))
  }
  const seen = new Set<string>(), tests: Finding[] = [], unmeasured: string[] = []
  for (const f of check(drawn.model, drawn.settings)) if (f.fix) {
    if (!measurable(f.fix.patch)) { unmeasured.push(f.title); continue }
    const same = JSON.stringify(f.fix.patch)
    if (!seen.has(same)) { seen.add(same); tests.push(f) } // several problems can share one fix
  }
  on.total?.(burnable(drawn.model).length * MAP_RUNS * 2 - MAP_RUNS + (tests.length + 2) * FIX_RUNS)
  const before = await mapRisk(drawn, size, run, on.room)
  on.before?.(before)
  const at = before.rooms.find((r) => r.room === before.worst)!
  const [base, afterMap, ...results] = await Promise.all([
    outcome(drawn, at, size, FIX_RUNS, run),
    mapRisk(after, size, run, undefined, before.worst),
    ...tests.map((f) => outcome(applyPatch(drawn.model, drawn.settings, f.fix!.patch), at, size, FIX_RUNS, run)),
  ])
  const fixes = tests.map((f, i): FixResult => ({ label: fixName(f), required: f.level !== 'ok', ...results[i] }))
    .sort((a, b) => worse(b, a))
  return done({ before, base, fixes, unmeasured }, afterMap)
}

// --- Designs proposed by the AI engineer

export type Change =
  | { type: 'add_exit'; x: number; y: number; width: number }
  | { type: 'widen_exit'; id: string; width: number }
  | { type: 'add_alarm' }
  | { type: 'add_sprinklers' }

export interface Proposal extends Design { patches: Patch[]; placed: string[]; warnings: string[]; critical: string[] }

/** Turns requested changes into a real design, or throws with a reason the AI can act on. */
export function propose(drawn: Design, changes: Change[]): Proposal {
  let d = drawn
  const patches: Patch[] = [], placed: string[] = [], warnings: string[] = []
  const apply = (p: Patch) => { d = applyPatch(d.model, d.settings, p); patches.push(p) }
  const upper = drawn.settings.floor === 'upper'
  for (const c of changes) {
    if (c.type === 'add_exit') {
      if (!(c.width >= 0.9 && c.width <= 3)) throw new Error('Exit width must be between 0.9 and 3 metres.')
      const g = d.model.grid
      const sites = wallSites(g).map((s) => ({ s, far: Math.hypot(cx(g, s.i) - c.x, cy(g, s.i) - c.y) })).filter((q) => q.far <= 6).sort((a, b) => a.far - b.far)
      const id = `N${d.model.exits.filter((e) => e.added).length + 1}`
      let hit = null
      for (const { s } of sites) {
        const e = doorAt(g, s, c.width, id)
        if (e && !d.model.exits.some((q) => q.cells.some((k) => e.cells.includes(k)) || Math.hypot(q.x - e.x, q.y - e.y) < (q.width + c.width) / 2)) { hit = e; break }
      }
      if (!hit) throw new Error(`No clear stretch of outside wall ${c.width} m wide within 6 m of (${c.x}, ${c.y}).`)
      const room = d.model.rooms[g.room[hit.cells[0]]]
      if (isPrivate(d.model, room)) warnings.push(`${id} opens from Room ${room.id + 1}, which has a single door and could be locked (10.12.5.1). Use a shared space.`)
      placed.push(`${id} at (${hit.x.toFixed(1)}, ${hit.y.toFixed(1)}) in Room ${room.id + 1}`)
      apply({ addExits: [upper ? { ...hit, kind: 'stair' } : hit] })
    } else if (c.type === 'widen_exit') {
      const e = d.model.exits.find((q) => q.id === c.id && q.open)
      if (!e) throw new Error(`There is no usable exit called ${c.id}.`)
      if (!(c.width > e.width && c.width <= 4)) throw new Error(`${c.id} is ${e.width.toFixed(2)} m wide. The new width must be larger, up to 4 metres.`)
      apply({ widen: [{ id: c.id, width: c.width }] })
    } else {
      const id = c.type === 'add_alarm' ? 'alarm' : 'sprinkler'
      const f = check(d.model, d.settings).find((q) => q.id === id)
      if (!f?.fix || !measurable(f.fix.patch)) throw new Error(`This design already has ${id === 'alarm' ? 'an alarm' : 'sprinklers'}.`)
      apply(f.fix.patch)
    }
  }
  // Signs, lights and the like follow from the layout, so the code checks place them.
  for (let n = 0; n < 25; n++) {
    const next = check(d.model, d.settings).find((f) => f.fix && f.level !== 'ok' && !measurable(f.fix.patch))
    if (!next) break
    apply(next.fix!.patch)
  }
  const critical = check(d.model, d.settings).filter((f) => f.level === 'critical' || f.level === 'fix').map((f) => `${f.title}. ${f.detail}`)
  return { ...d, patches, placed, warnings, critical }
}

/** Orders designs: meets the code first, then fewest people lost, then fewest changes. Negative when `a` is better. */
export function better(a: { problems: number; map: RiskMap; changes: number }, b: typeof a) {
  const top = (m: RiskMap) => m.rooms.find((r) => r.room === m.worst)!
  return a.problems - b.problems || Math.round((a.map.average - b.map.average) * 10) || Math.round((top(a.map).lost - top(b.map).lost) * 10)
    || a.changes - b.changes || (top(a.map).clear ?? 1e9) - (top(b.map).clear ?? 1e9)
}
