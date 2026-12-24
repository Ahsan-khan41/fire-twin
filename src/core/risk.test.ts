import { expect, it } from 'vitest'
import { Plan } from './fixture'
import { buildModel } from './geometry'
import { extractWalls, guessWallThickness } from './plan'
import { analyse, analysisKey, better, mapRisk, measurable, propose, versions, type Run } from './risk'
import { check, fixAll, placeOf, travelMap } from './rules'
import { burn, simulate } from './sim'
import type { Settings } from './types'

const settings: Settings = { use: 'office', storeys: 3, floor: 'ground', height: 3, sprinklers: false, alarm: false, people: 40 }
const run: Run = async (j) => simulate({ ...j, record: false }).summary
/** Three rooms off a corridor whose only exit is at its right end */
const drawn = () => {
  const p = new Plan(24, 9).outer().rect(0, 6, 24, 0.16).rect(8, 0, 0.16, 6).rect(16, 0, 0.16, 6)
  for (const x of [3.5, 11.5, 19.5]) p.gapH(x, 6, 0.9, 0.16)
  p.gapV(23.76, 7, 1.2)
  const r = p.raster()
  return { model: buildModel(extractWalls(r, guessWallThickness(r)), r, p.mPerPx, 'ground')!, settings }
}

it('finds the deadliest room, ranks the fixes and measures the improvement', async () => {
  const d = drawn()
  expect(d.model.rooms).toHaveLength(4)
  const seen: number[] = []
  const a = await analyse(d, [], 'fast', run, { room: (r) => seen.push(r.room) })
  expect(seen).toHaveLength(4)
  const worst = a.before.rooms.find((r) => r.room === a.before.worst)!
  expect(worst.lost).toBe(Math.max(...a.before.rooms.map((r) => r.lost)))
  expect(a.base.lost).toBeGreaterThan(0)
  for (let i = 1; i < a.fixes.length; i++) expect(a.fixes[i].lost).toBeGreaterThanOrEqual(a.fixes[i - 1].lost)
  expect(a.after.average).toBeLessThan(a.before.average)
  expect(a.unmeasured.some((t) => /sign/i.test(t))).toBe(true)
  // Accepting the suggested fixes gives the same analysis, so it is not out of date afterwards.
  expect(analysisKey(d, versions(d, a.patches).patches, 'fast')).toBe(a.key)
  const reordered = a.patches.map((p) => Object.fromEntries(Object.entries(p).reverse()))
  expect(analysisKey(d, reordered, 'fast')).toBe(a.key)
  expect(analysisKey({ ...d, settings: { ...settings, people: 41 } }, a.patches, 'fast')).not.toBe(a.key)
}, 60000)

it('turns AI changes into a design that meets the code, and explains what it cannot do', () => {
  const d = drawn()
  const corridor = d.model.rooms.reduce((x, r) => (r.y > x.y ? r : x))
  const p = propose(d, [{ type: 'add_exit', x: corridor.x - 4, y: corridor.y, width: 1.2 }, { type: 'add_alarm' }])
  expect(p.model.exits.filter((e) => e.added)).toHaveLength(1)
  expect(p.critical).toEqual([])
  expect(p.warnings).toEqual([])
  expect(check(p.model, p.settings).some((f) => f.level === 'fix' && !measurable(f.fix!.patch))).toBe(false)
  expect(propose(d, [{ type: 'add_exit', x: d.model.rooms[0].x, y: 4, width: 1.2 }]).warnings[0]).toMatch(/locked/)
  expect(() => propose(d, [{ type: 'add_exit', x: 500, y: 500, width: 1.2 }])).toThrow(/outside wall/)
  expect(() => propose(d, [{ type: 'widen_exit', id: 'Z9', width: 2 }])).toThrow(/no usable exit/)
})

it('prefers a design that meets the code, then the one that saves more people', async () => {
  const d = drawn(), map = await mapRisk(d, 'fast', run)
  const none = { ...map, average: 0, rooms: map.rooms.map((r) => ({ ...r, lost: 0 })) }
  expect(better({ problems: 0, map, changes: 5 }, { problems: 1, map: none, changes: 1 })).toBeLessThan(0)
  expect(better({ problems: 0, map: none, changes: 5 }, { problems: 0, map, changes: 1 })).toBeLessThan(0)
  expect(better({ problems: 0, map, changes: 1 }, { problems: 0, map, changes: 2 })).toBeLessThan(0)
}, 60000)

it('adds the fewest exits a long building needs, and stops', () => {
  // A 130 m corridor with one way out at its left end, and a 30 m limit
  const p = new Plan(130, 6).outer().gapV(0, 2, 1.2), r = p.raster()
  const m = buildModel(extractWalls(r, guessWallThickness(r)), r, p.mPerPx, 'ground')!, s = { ...settings, storeys: 1 }
  const f = fixAll(m, s), left = check(f.model, f.settings)
  expect(left.filter((q) => q.level === 'critical' || q.level === 'fix')).toEqual([])
  const n = f.model.exits.filter((e) => e.added).length
  expect(n).toBeGreaterThan(0)
  expect(n).toBeLessThanOrEqual(2)
  expect(f.patches.length).toBeLessThan(10)
}, 60000)

it('burns only the fixes again when the plan as drawn was already measured', async () => {
  const d = drawn(), first = await analyse(d, [], 'fast', run)
  let burns = 0
  const again = await analyse(d, first.patches.slice(0, 1), 'fast', (j) => { burns++; return run(j) }, {}, first)
  expect(burns).toBe((d.model.rooms.length - 1) * 3 + 5)
  expect(again.before).toEqual(first.before)
  expect(again.fixes).toEqual(first.fixes)
  expect(again.key).not.toBe(first.key)
}, 60000)

it('points to every problem that has a place, and draws the longest walk to its exit', () => {
  const d = drawn(), { model: m } = d, all = check(m, d.settings)
  const f = all.find((q) => q.id === 'travel')!, p = placeOf(f, m)!, end = p.route!.at(-1)!, g = m.grid
  expect(p.at).toEqual([{ x: f.at!.x, y: f.at!.y }])
  expect(p.route!.length).toBeGreaterThan(5)
  expect(travelMap(m)[Math.floor(end.y / g.cell) * g.w + Math.floor(end.x / g.cell)]).toBe(0)
  for (const q of all) if (q.level === 'critical' || q.level === 'fix') expect(placeOf(q, m)?.at.length, q.id).toBeGreaterThan(0)
})

it('shows the very run its number comes from', async () => {
  const d = drawn(), map = await mapRisk(d, 'fast', run), r = map.rooms.find((q) => q.room === map.worst)!, job = { ...d, people: 40, fire: { x: r.x, y: r.y }, size: 'fast' as const }
  const shown = simulate({ ...job, seed: r.seed!, record: true }), last = shown.state.slice((shown.frames - 1) * shown.nPeople)
  expect(r.lost).toBeGreaterThan(0)
  expect(last.filter((s) => s !== 2)).toHaveLength(r.lost)
  expect(last.filter((s) => s === 3)).toHaveLength(r.down!)
  const b = burn(job, 2)
  expect(b.result.summary.people - b.result.summary.out).toBe(Math.max(...b.runs.map((q) => q.people - q.out)))
}, 60000)

it('follows everyone on a crowded floor, so the queue at a small exit shows', () => {
  const { model } = drawn(), fire = { x: model.rooms[0].x, y: model.rooms[0].y }
  const r = simulate({ model, settings, people: 1500, fire, size: 'medium', seed: 1, record: true }), s = r.summary, g = model.grid
  expect(s.people).toBe(1500)
  expect(s.out + s.inside + s.overcome).toBe(1500)
  expect(s.inside).toBeGreaterThan(0)
  // The last picture shows the same numbers as the result.
  const last = r.state.slice((r.frames - 1) * r.nPeople)
  expect([last.filter((q) => q === 2).length, last.filter((q) => q === 3).length]).toEqual([s.out, s.overcome])
  // A crowd must never push anyone into a wall, where they would be stuck for good.
  let walled = 0
  for (let k = 0; k < r.px.length; k++) if (!g.inside[Math.floor(r.py[k] / g.cell) * g.w + Math.floor(r.px[k] / g.cell)]) walled++
  expect(walled).toBe(0)
}, 60000)
