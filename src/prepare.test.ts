import { expect, it } from 'vitest'
import { Plan } from './core/fixture'
import { buildModel } from './core/geometry'
import { extractWalls, guessWallThickness } from './core/plan'
import { judge } from './prepare'

const p = new Plan(20, 9).outer().gapV(0, 4, 1.2).gapV(19.76, 4, 1.2), r = p.raster()
const m = buildModel(extractWalls(r, guessWallThickness(r)), r, p.mPerPx, 'ground')!
const [one, two] = m.exits.filter((e) => e.open)
const says = (id: string, way_out: 'yes' | 'no' | 'unsure') => ({ id, way_out, why: 'It looks like a window.' })

it('takes out a false exit at once, but asks before counting anything new', () => {
  const v = judge(m, { marks: [says(one.id, 'no'), says(two.id, 'unsure')], missed: [{ kind: 'stair', x: 50, y: 60, why: 'Steps drawn here.' }] })
  expect(v.toggles).toEqual({ [one.id]: false })
  expect(v.checked!.removed.map((q) => q.id)).toEqual([one.id])
  expect(v.checked!.asks.map((q) => [q.id, q.kind])).toEqual([[two.id, 'door'], [undefined, 'stair']])
  const shut = { ...m, exits: m.exits.map((e) => (e.id === one.id ? { ...e, open: false } : e)) }
  expect(judge(shut, { marks: [says(one.id, 'yes')], missed: [] })).toMatchObject({ toggles: {}, checked: { asks: [{ id: one.id }] } })
})

it('never takes away every exit by itself', () => {
  const v = judge(m, { marks: [says(one.id, 'no'), says(two.id, 'no')], missed: [] })
  expect(v.toggles).toEqual({})
  expect(v.checked!.asks).toHaveLength(2)
})
