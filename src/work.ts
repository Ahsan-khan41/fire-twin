import type { Setup, Work } from '../server/schema'
import { buildModel, stairAt } from './core/geometry'
import { bounds, extractWalls, guessWallThickness, type Raster } from './core/plan'
import type { Model, Settings } from './core/types'

export const START: Settings = { use: 'office', storeys: 3, floor: 'upper', height: 3, sprinklers: false, alarm: false }

/** First reading of a new drawing, or null when it has no walls */
export function firstWork(r: Raster, metres: number | null): Work | null {
  const thick = guessWallThickness(r)
  const b = bounds(extractWalls(r, thick), r.w, r.h)
  if (!b) return null
  const y = (b.y0 + b.y1) / 2
  return { setup: { thick, edits: [], scale: { x0: b.x0, y0: y, x1: b.x1, y1: y }, metres, toggles: {} }, settings: START, patches: [], fire: null, size: 'fast', toFix: null }
}

/** Walls found in the drawing, with manual corrections applied */
export function wallsFrom(raster: Raster, thick: number, edits: Setup['edits']): Uint8Array {
  const { w, h } = raster
  const m = extractWalls(raster, thick)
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
export function drawnModel(raster: Raster, walls: Uint8Array, mPerPx: number, floor: Settings['floor'], edits: Setup['edits'], toggles: Setup['toggles']): Model | null {
  if (!mPerPx) return null
  const m = buildModel(walls, raster, mPerPx, floor)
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
