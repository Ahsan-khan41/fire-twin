import { expect, it } from 'vitest'
import { Plan } from './fixture'
import { buildModel } from './geometry'
import { extractWalls, guessWallThickness } from './plan'
import { analyse, analysisKey, better, mapRisk, measurable, propose, versions, type Run } from './risk'
import { check } from './rules'
import { simulate } from './sim'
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
