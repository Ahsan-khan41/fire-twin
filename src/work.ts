import type { Setup, Work } from '../server/schema'
import { buildModel, idx, stairAt } from './core/geometry'
import { bounds, guessWalls, readWalls, type Raster } from './core/plan'
import type { Model, Settings } from './core/types'
import { FIRE_FOR } from './core/sim'
import type { PlanReading } from './read'

export const START: Settings = { use: 'office', storeys: 3, floor: 'upper', height: 3, sprinklers: false, alarm: false }

/** First reading of a new drawing, or null when it has no walls */
export function firstWork(r: Raster, metres: number | null): Work | null {
  const thick = guessWalls(r)
  const b = bounds(readWalls(r, thick), r.w, r.h)
  if (!b) return null
  const y = (b.y0 + b.y1) / 2
  return { setup: { thick, edits: [], scale: { x0: b.x0, y0: y, x1: b.x1, y1: y }, metres, toggles: {} }, settings: START, patches: [], fire: null, size: 'fast', toFix: null }
}

/** Walls found in the drawing, with manual corrections applied */
export function wallsFrom(raster: Raster, thick: number, edits: Setup['edits']): Uint8Array {
  const { w, h } = raster
  const m = readWalls(raster, thick)
  for (const e of edits) {
    if (e.type === 'erase') {
      for (let y = Math.max(0, Math.floor(Math.min(e.y0, e.y1))); y < Math.min(h, Math.max(e.y0, e.y1)); y++)
        for (let x = Math.max(0, Math.floor(Math.min(e.x0, e.x1))); x < Math.min(w, Math.max(e.x0, e.x1)); x++) m[y * w + x] = 0
    } else if (e.type === 'wall') {
      const n = Math.ceil(Math.hypot(e.x1 - e.x0, e.y1 - e.y0)), r = Math.max(2, Math.round(thick / 2))
      for (let k = 0; k <= n; k++) {
        const cx = Math.round(e.x0 + ((e.x1 - e.x0) * k) / n), cy = Math.round(e.y0 + ((e.y1 - e.y0) * k) / n)
        for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) m[y * w + x] = 1
      }
    }
  }
  return m
}

export const metresPerPixel = ({ metres, scale: s }: Setup) => (metres ? metres / Math.hypot(s.x1 - s.x0, s.y1 - s.y0) : 0)

/** The building as drawn, before any fixes */
export function drawnModel(raster: Raster, walls: Uint8Array, mPerPx: number, floor: Settings['floor'], edits: Setup['edits'], toggles: Setup['toggles'], names: Setup['names'] = []): Model | null {
  if (!mPerPx) return null
  const m = buildModel(walls, raster, mPerPx, floor, edits.filter((e) => e.type === 'space').map((e) => ({ x: e.x0, y: e.y0 })), names)
  if (!m || !m.area) return null
  for (const e of edits) if (e.type === 'stair') {
    const g = m.grid
    const rect = { x: (Math.min(e.x0, e.x1) - g.px0) * mPerPx, y: (Math.min(e.y0, e.y1) - g.py0) * mPerPx, w: Math.abs(e.x1 - e.x0) * mPerPx, h: Math.abs(e.y1 - e.y0) * mPerPx }
    const s = stairAt(g, rect, Math.min(rect.w, rect.h))
    if (s.cells.length) m.exits.push({ ...s, id: `S${m.exits.filter((q) => q.kind === 'stair').length + 1}`, open: floor === 'upper' })
  }
  m.exits = m.exits.map((e) => (e.id in toggles ? { ...e, open: toggles[e.id] } : e))
  return m
}

/** Gives rooms their names, and lists the named spaces outside */
export function named(m: Model, names: Setup['names']): Model {
  if (!names?.length) return m
  const g = m.grid, by = new Map<number, { text: string; x: number; y: number }>(), outside: NonNullable<Model['outside']> = []
  for (const q of names) {
    const x = (q.x - g.px0) * g.mPerPx, y = (q.y - g.py0) * g.mPerPx, id = roomAt(m, x, y)
    if (id >= 0 && !q.open) by.set(id, { text: q.text, x, y })
    else if (id < 0) outside.push({ name: q.text, x, y })
    else if (!by.has(id)) by.set(id, { text: q.text, x, y })
  }
  return { ...m, outside, rooms: m.rooms.map((r) => { const q = by.get(r.id); return q ? { ...r, name: q.text, at: { x: q.x, y: q.y } } : r }) }
}

/** The room at a point in metres, looking a little way around it, or -1 outside */
export function roomAt({ grid: g }: Model, x: number, y: number): number {
  for (const d of [0, 0.2, 0.4]) for (const [a, b] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d]]) { const r = g.room[idx(g, x + a, y + b)]; if (r >= 0) return r }
  return -1
}

/** A likely width in metres, used only to look for stairs before the real one is known */
const PROBE = 20

/** Fills in a plan from the writing on it */
export function applyReading(w: Work, raster: Raster, walls: Uint8Array, r: PlanReading): Work {
  const s = w.setup.scale, k = r.metresPerPixel
  const settings = { ...w.settings, ...r.settings }
  // Nothing on the drawing says which floor it is: one with no stairs is most likely a building with only a ground floor.
  if (!r.settings.floor && !drawnModel(raster, walls, metresPerPixel(w.setup) || k || PROBE / Math.hypot(s.x1 - s.x0, s.y1 - s.y0), 'ground', w.setup.edits, {}, r.labels)?.exits.some((e) => e.kind === 'stair')) {
    settings.floor = 'ground'
    if (!r.settings.storeys) settings.storeys = 1
  }
  if (settings.floor === 'upper') settings.storeys = Math.max(2, settings.storeys)
  const setup: Setup = { ...w.setup, checked: undefined, read: { by: r.by, scale: !!k }, names: r.labels, toggles: {}, ...(k ? { metres: Math.round(Math.hypot(s.x1 - s.x0, s.y1 - s.y0) * k * 1000) / 1000, unit: r.unit } : w.setup.metres ? {} : { unit: r.unit }) }
  // Other words name a room only where nothing else does, so a stray note never divides one.
  const m = drawnModel(raster, walls, metresPerPixel(setup), settings.floor, setup.edits, {}, setup.names)
  if (m) {
    const g = m.grid, at = (q: { x: number; y: number }) => roomAt(m, (q.x - g.px0) * g.mPerPx, (q.y - g.py0) * g.mPerPx)
    const taken = new Set(r.labels.map(at))
    for (const q of r.others) { const id = at(q); if (id >= 0 && !taken.has(id)) { taken.add(id); setup.names = [...setup.names!, q] } }
  }
  return { ...w, setup, settings, size: FIRE_FOR[settings.use], patches: [], fire: null, toFix: null }
}
