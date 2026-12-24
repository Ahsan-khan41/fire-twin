// Plans whose walls are two thin lines, as most house drawings are.
import { describe, expect, it } from 'vitest'
import { buildModel } from './geometry'
import { WINDOW } from './hollow'
import { guessWalls, HOLLOW, readWalls } from './plan'
import { check, fixAll, isPrivate } from './rules'
import type { Settings } from './types'

const W = 460, H = 380, T = 8
/** A 4-room house, 40 px to the metre, with a window, a stair, a dimension line and some writing */
function house() {
  const ink = new Uint8Array(W * H)
  const dot = (x: number, y: number) => { ink[y * W + x] = 1 }
  const h = (x0: number, x1: number, y: number) => { for (let x = x0; x <= x1; x++) dot(x, y) }
  const v = (x: number, y0: number, y1: number) => { for (let y = y0; y <= y1; y++) dot(x, y) }
  const box = (x0: number, y0: number, x1: number, y1: number) => { h(x0, x1, y0); h(x0, x1, y1); v(x0, y0, y1); v(x1, y0, y1) }
  // Outer walls, with a front door at the bottom (200–236) and a window at the top (100–150)
  box(40, 40, 420, 40 + T); box(40, 40 + T, 40 + T, 340 - T); box(420 - T, 40 + T, 420, 340 - T)
  box(40, 340 - T, 200, 340); box(236, 340 - T, 420, 340)
  v(100, 40, 48); v(150, 40, 48); h(100, 150, 44)
  // One wall across and one down, each with a door
  box(40 + T, 180, 100, 180 + T); box(136, 180, 420 - T, 180 + T)
  box(230, 40 + T, 230 + T, 90); box(230, 126, 230 + T, 180)
  // Things that are not walls
  for (let x = 300; x <= 390; x += 10) v(x, 230, 290)
  h(40, 420, 15); v(40, 11, 19); v(420, 11, 19)
  for (const x of [120, 130, 140]) { v(x, 110, 118); h(x, x + 5, 110); h(x, x + 5, 114) }
  return { w: W, h: H, ink }
}

describe('walls drawn as two thin lines', () => {
  const r = house(), walls = readWalls(r, HOLLOW)
  it('are recognised without being told', () => expect(guessWalls(r)).toBe(HOLLOW))
  it('are filled in, with windows as glass', () => {
    expect(walls[44 * W + 70]).toBe(1)
    expect(walls[250 * W + 44]).toBe(1)
    expect(walls[44 * W + 125]).toBe(WINDOW)
  })
  it('leave out stairs, writing and dimension lines', () => {
    for (const [x, y] of [[345, 260], [130, 112], [230, 15]]) expect(walls[y * W + x]).toBe(0)
  })

  const m = buildModel(walls, r, 1 / 40, 'ground')!
  const s: Settings = { use: 'apartment', floor: 'ground', storeys: 1, height: 3, sprinklers: false, alarm: false }
  it('give the right rooms, doors and exit', () => {
    expect(m.rooms).toHaveLength(3)
    expect(m.doors).toHaveLength(2)
    const out = m.exits.filter((e) => e.open)
    expect(out).toHaveLength(1)
    expect(out[0].width).toBeGreaterThan(0.75)
    expect(out[0].width).toBeLessThan(1.05)
  })
  it('get a second exit that is not through a private room', () => {
    const fixed = fixAll(m, s)
    const added = fixed.model.exits.filter((e) => e.added)
    expect(added.length).toBeGreaterThan(0)
    for (const e of added) {
      const g = m.grid, near = m.rooms.filter((q) => e.cells.some((c) => g.room[c] === q.id))
      expect(near.some((q) => isPrivate(m, q))).toBe(false)
    }
    expect(check(fixed.model, fixed.settings).some((f) => f.level === 'critical')).toBe(false)
  })
  it('lose a space marked as outdoors, and its walls stop leading outside', () => {
    const top = m.rooms.reduce((a, b) => (a.y < b.y ? a : b)), g = m.grid
    const spot = { x: top.x / g.mPerPx + g.px0, y: top.y / g.mPerPx + g.py0 }
    expect(buildModel(walls, r, 1 / 40, 'ground', [spot])!.rooms).toHaveLength(2)
  })
})
