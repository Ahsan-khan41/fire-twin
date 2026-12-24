import { describe, expect, it } from 'vitest'
import { Plan } from './fixture'
import { buildModel } from './geometry'
import { extractWalls, guessWallThickness, rasterFromRGBA } from './plan'
import { applyPatch, check, fixAll, people, travelLimit, travelMap } from './rules'
import { burn, feedFire, layerHeight, simulate, type Zone } from './sim'
import type { Settings } from './types'

const settings: Settings = { use: 'shop', storeys: 1, floor: 'ground', height: 3, sprinklers: false, alarm: false }
const model = (p: Plan, floor: 'ground' | 'upper' = 'ground') => {
  const r = p.raster()
  return buildModel(extractWalls(r, guessWallThickness(r)), r, p.mPerPx, floor)!
}
const find = (m: ReturnType<typeof model>, s: Settings, id: string) => check(m, s).find((f) => f.id === id)!

/** 20 x 12 m: two rooms joined by a 0.9 m door, one 1.2 m exit, one window */
const twoRooms = () => new Plan(20, 12).outer().rect(9.9, 0, 0.16, 12).gapV(9.9, 5, 0.9, 0.16).gapH(3, 11.76, 1.2).windowH(14, 0, 2)

describe('reading a plan', () => {
  it('finds rooms, the door between them, the exit and the window', () => {
    const m = model(twoRooms())
    expect(m.rooms.length).toBe(2)
    expect(m.doors.length).toBe(1)
    expect(m.doors[0].width).toBeCloseTo(0.9, 1)
    expect(m.exits.filter((e) => e.open).length).toBe(1)
    expect(m.exits.find((e) => e.open)!.width).toBeCloseTo(1.2, 1)
    expect(m.exits.filter((e) => !e.open).length).toBe(1)
    expect(Math.abs(m.area - 19.36 * 11.52) / 223).toBeLessThan(0.08)
  })
  it('copes with a wide shopfront without losing the building', () => {
    const m = model(new Plan(20, 12).outer().gapH(8, 11.76, 3.6))
    expect(m.area).toBeGreaterThan(200)
    expect(m.exits[0].width).toBeCloseTo(3.6, 1)
  })
  it('measures a staircase from its step lines', () => {
    const m = model(new Plan(20, 12).outer().gapH(3, 11.76, 1.2).stair(15, 3, 1.1, 0.26, 12), 'upper')
    const s = m.exits.find((e) => e.kind === 'stair')!
    expect(s.width).toBeCloseTo(1.1, 1)
    expect(s.tread!).toBeCloseTo(0.26, 1)
    expect(s.risers).toBe(12)
    expect(m.exits.filter((e) => e.open).map((e) => e.kind)).toEqual(['stair'])
  })
  it('reads white-on-black drawings the same way', () => {
    const p = twoRooms()
    const px = new Uint8Array(p.w * p.h * 4)
    p.ink.forEach((v, i) => { px.fill(v ? 255 : 0, i * 4, i * 4 + 3); px[i * 4 + 3] = 255 })
    expect(rasterFromRGBA(px, p.w, p.h).ink).toEqual(p.ink)
  })
})

describe('code checks', () => {
  it('uses the shop occupant load by floor', () => {
    const m = model(twoRooms())
    expect(people(m, settings)).toBe(Math.ceil(m.area / 2.8))
    expect(people(m, { ...settings, floor: 'upper' })).toBe(Math.ceil(m.area / 5.6))
  })
  it('measures travel around walls, not through them', () => {
    const m = model(twoRooms())
    const d = travelMap(m)
    const far = Math.max(...Array.from(d).filter((v) => v < Infinity))
    // Straight line from the exit to the far corner is about 18 m; through the door is about 20 m.
    expect(far).toBeGreaterThan(18.5)
    expect(far).toBeLessThan(23)
  })
  it('counts exits at each occupant threshold', () => {
    const m = model(twoRooms())
    for (const [n, need] of [[500, 2], [501, 3], [1000, 3], [1001, 4]]) expect(find({ ...m, exits: [] }, { ...settings, people: n }, 'count').title).toContain(`${need} needed`)
  })
  it('allows a longer walk only with sprinklers', () => {
    expect(travelLimit(settings)).toBe(30)
    expect(travelLimit({ ...settings, sprinklers: true })).toBe(45)
  })
  it('checks capacity at the exact limit', () => {
    const m = model(twoRooms())
    const exits = ['a', 'b'].map((id) => ({ ...m.exits.find((e) => e.open)!, id, width: 1 }))
    const two = { ...m, exits } // 200 people each way
    expect(find(two, { ...settings, people: 400 }, 'capacity').level).toBe('ok')
    expect(find(two, { ...settings, people: 401 }, 'capacity').level).toBe('critical')
  })
  it('flags a narrow stair and passes a 1.5 m one', () => {
    const at = (w: number) => find(model(new Plan(20, 12).outer().stair(15, 3, w, 0.3, 12), 'upper'), { ...settings, floor: 'upper', storeys: 2 }, 'stair-S1').level
    expect(at(1.1)).toBe('critical')
    expect(at(1.52)).toBe('ok')
  })
  it('puts a new exit on the corridor, not through a private room', () => {
    // 30 x 14 m: a corridor along the bottom with three single-door rooms above it, exit at the right end
    const p = new Plan(30, 14).outer().rect(0, 11, 30, 0.16).rect(10, 0, 0.16, 11).rect(20, 0, 0.16, 11)
    for (const x of [4, 14, 24]) p.gapH(x, 11, 0.9, 0.16)
    const m = model(p.gapV(29.76, 12, 1.2))
    const e = find(m, settings, 'count').fix!.patch.addExits![0]
    const r = m.rooms[m.grid.room[e.cells[0]]]
    expect(m.doors.filter((d) => d.a === r.id || d.b === r.id).length).toBe(3)
  })
  it('fixes everything that has a fix', () => {
    for (const s of [settings, { ...settings, floor: 'upper' as const, storeys: 3 }]) {
      const f = fixAll(model(twoRooms(), s.floor), s)
      expect(check(f.model, f.settings).filter((q) => q.level === 'critical' || (q.level === 'fix' && q.fix))).toEqual([])
    }
  })
})

describe('burn simulation', () => {
  it('fills a room with smoke at the rate experiments show (NFPA 92 correlation)', () => {
    const Q = 1000, H = 5, area = 150
    const z: Zone = { m: 0, E: 0, soot: 0, co: 0 }
    for (let n = 1; n <= 400; n++) {
      feedFire(z, Q, 0.25, area, H)
      const t = n * 0.25
      const expected = H * (1.11 - 0.28 * Math.log((t * Q ** (1 / 3) * H ** (-4 / 3)) / (area / H ** 2)))
      if (expected < H * 0.9 && expected > H * 0.25) expect(Math.abs(layerHeight(z, area, H) - expected) / H).toBeLessThan(0.15)
    }
  })
  const m = model(twoRooms())
  const base = { model: m, settings, people: 60, fire: { x: 4 + 5, y: 4 + 3 }, size: 'fast' as const }
  it('gives the same answer for the same input', () => {
    const a = simulate({ ...base, seed: 3, record: true }), b = simulate({ ...base, seed: 3, record: true })
    expect(a.summary).toEqual(b.summary)
    expect(a.px).toEqual(b.px)
  })
  it('accounts for everyone and never walks through walls', () => {
    const r = simulate({ ...base, seed: 1, record: true })
    expect(r.summary.out + r.summary.overcome + r.summary.inside).toBe(60)
    const g = m.grid
    for (let k = 0; k < r.px.length; k++) expect(g.inside[Math.floor(r.py[k] / g.cell) * g.w + Math.floor(r.px[k] / g.cell)]).toBe(1)
  })
  it('never leaves a walker stuck on a clear route', () => {
    // Narrow side exit at the end of a corridor, where overshooting used to trap people
    const p = new Plan(30, 14).outer().rect(0, 11, 30, 0.16).rect(10, 0, 0.16, 11).rect(20, 0, 0.16, 11)
    for (const x of [4, 14, 24]) p.gapH(x, 11, 0.9, 0.16)
    const c = model(p.gapV(29.76, 12, 1).gapV(0, 12, 1))
    const f = applyPatch(c, settings, { alarm: true })
    for (let seed = 1; seed <= 6; seed++) {
      const { summary } = simulate({ model: f.model, settings: f.settings, people: 60, fire: { x: 4 + 15, y: 4 + 3 }, size: 'medium', seed, record: false })
      expect(summary.clear).not.toBeNull()
      expect(summary.clear! - summary.detected!).toBeLessThan(130) // at most 65 s to react, then a walk under 30 m
    }
  })
  it('warns people when sprinklers open, even without a separate alarm', () => {
    const run = (sprinklers: boolean) => simulate({ ...base, settings: { ...settings, sprinklers }, seed: 1, record: false }).summary
    const wet = run(true)
    expect(wet.sprinkler).not.toBeNull()
    expect(wet.detected).toBe(wet.sprinkler)
    expect(wet.clear!).toBeLessThanOrEqual(run(false).clear ?? 999)
  })
  it('traps people when there is no way out', () => {
    const r = simulate({ ...base, model: { ...m, exits: [] }, seed: 1, record: false })
    expect(r.summary.out).toBe(0)
  })
  it('lets more people out after the fixes', () => {
    const before = burn({ ...base, people: 80 }, 2)
    const f = fixAll(m, { ...settings, people: 80 })
    const g = applyPatch(f.model, f.settings, { alarm: true })
    const after = burn({ ...base, model: g.model, settings: g.settings, people: 80 }, 2)
    const out = (b: typeof before) => b.runs.reduce((s, r) => s + r.out, 0)
    expect(out(after)).toBeGreaterThanOrEqual(out(before))
    expect(after.runs[0].clear ?? 999).toBeLessThan(before.runs[0].clear ?? 1000)
  })
})
