import { expect, it } from 'vitest'
import { Plan } from './core/fixture'
import { applyReading, firstWork, wallsFrom } from './work'

const read = (p: Plan, settings = {}) => {
  const r = p.raster(), w = firstWork(r, null)!
  return applyReading(w, r, wallsFrom(r, w.setup.thick, []), { labels: [], others: [], settings, metresPerPixel: null, unit: 'm', by: 'app' } as never).settings
}
it('takes a plan without stairs for a ground floor, unless the drawing says otherwise', () => {
  expect(read(new Plan(20, 12).outer().gapH(8, 11.76, 1.2))).toMatchObject({ floor: 'ground', storeys: 1 })
  expect(read(new Plan(20, 12).outer().stair(3, 2, 1.5, 0.3, 10))).toMatchObject({ floor: 'upper' })
  expect(read(new Plan(20, 12).outer(), { floor: 'upper' })).toMatchObject({ floor: 'upper' })
})
