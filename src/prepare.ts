// Turns an uploaded drawing into a building without asking anything: walls, names, sizes, then the ways out.
import type { Setup, Work } from '../server/schema'
import type { Verdict } from '../server/verify'
import { api } from './api'
import type { Model } from './core/types'
import type { Drawing } from './load'
import { checkExits, readDrawing } from './read'
import { applyReading, drawnModel, metresPerPixel } from './work'

export type Stage = 'read' | 'verify'
export interface Prepared { work: Work; /** Something that did not work, in plain words */ note?: string; named: boolean }

export async function prepare(drawing: Drawing, walls: Uint8Array, base: Work, planId: string, on: (s: Stage) => void = () => {}): Promise<Prepared> {
  on('read')
  const r = await readDrawing(drawing, walls, planId)
  const work = applyReading(base, drawing.raster, walls, r)
  const { setup, settings } = work
  const model = drawnModel(drawing.raster, walls, metresPerPixel(setup), settings.floor, setup.edits, setup.toggles, setup.names)
  const named = r.labels.length > 0
  // If Claude could not read the drawing, asking it to check the exits would only fail again.
  if (!model?.exits.length || r.note || !(await api.ai().catch(() => ({ on: false }))).on) return { work, note: r.note, named }
  on('verify')
  try {
    const v = await checkExits(drawing, model, settings.floor, planId)
    return { work: { ...work, setup: { ...setup, ...judge(model, v) } }, named }
  } catch (e) { return { work, note: `The AI could not double-check the exits. ${(e as Error).message}`, named } }
}

/**
 * What to do with Claude's answers. Taking a false exit away can only make the building look worse, so that is done at once.
 * Anything that would make it look safer is left for a person to confirm.
 */
export function judge(m: Model, v: Verdict): Pick<Setup, 'toggles' | 'checked'> {
  const g = m.grid, says = new Map(v.marks.map((q) => [q.id, q]))
  const toggles: Setup['toggles'] = {}, removed: NonNullable<Setup['checked']>['removed'] = [], asks: NonNullable<Setup['checked']>['asks'] = []
  // If every way out were taken away, Claude or the reading is badly wrong, and a person has to look.
  const allGone = m.exits.filter((e) => e.open).every((e) => says.get(e.id)?.way_out === 'no')
  for (const e of m.exits) {
    const q = says.get(e.id)
    if (!q) continue
    if (e.open && q.way_out === 'no' && !allGone) { toggles[e.id] = false; removed.push({ id: e.id, why: q.why }) }
    else if (e.open ? q.way_out !== 'yes' : q.way_out === 'yes') asks.push({ id: e.id, kind: e.kind, x: e.x / g.mPerPx + g.px0, y: e.y / g.mPerPx + g.py0, why: q.why })
  }
  for (const q of v.missed) asks.push({ kind: q.kind === 'stair' ? 'stair' : 'door', x: q.x, y: q.y, why: q.why })
  return { toggles, checked: { removed, asks } }
}
