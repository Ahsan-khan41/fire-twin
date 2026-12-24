import { describe, expect, it } from 'vitest'
import { buildModel } from './geometry'
import { length, roomName, size, understand, type Text } from './labels'

/** Two rooms and an open plan space, drawn at 20 pixels to the metre */
function plan() {
  const w = 300, h = 260, ink = new Uint8Array(w * h), walls = new Uint8Array(w * h)
  const box = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ink[y * w + x] = walls[y * w + x] = 1 }
  box(40, 40, 260, 44); box(40, 216, 260, 220); box(40, 40, 44, 220); box(256, 40, 260, 220) // 11 m by 9 m
  box(148, 40, 152, 100); box(148, 118, 152, 220); box(152, 128, 200, 132); box(218, 128, 260, 132)
  for (let x = 80; x < 100; x++) for (let y = 216; y <= 220; y++) walls[y * w + x] = 0
  return { raster: { w, h, ink }, walls }
}
const at = (text: string, x: number, y: number, rough = false): Text => ({ text, x, y, ...(rough ? { rough } : {}) })

describe('reading the writing on a plan', () => {
  it('reads lengths in feet and metres', () => {
    expect(length(`11'-0"`)).toBeCloseTo(3.353, 3)
    expect(length(`6'-1½"`)).toBeCloseTo(1.867, 3)
    expect(length("20'")).toBeCloseTo(6.096, 3)
    expect(length('34.0 m')).toBe(34)
    expect(length('3600')).toBe(3.6)
    expect(length('131.6 m')).toBe(131.6)
    expect(length('BATH')).toBeNull()
    expect(size(`12'-0"X8'-0"`)).toEqual([expect.closeTo(3.658, 3), expect.closeTo(2.438, 3)])
  })
  it('knows room names, one-letter mistakes and spaces open to the sky', () => {
    expect(roomName('DINNING ROOM')?.text).toBe('Dining room')
    expect(roomName('DRG. ROOM')?.text).toBe('Drawing room')
    for (const t of ['PUJA', 'FUJA', 'PUIA']) expect(roomName(t)?.text).toBe('Puja')
    expect(roomName('Kichen')?.text).toBe('Kitchen')
    expect(roomName('OFFICE 3')?.text).toBe('Office 3')
    expect(roomName('O.T.S.')).toEqual({ text: 'Open shaft', open: true })
    for (const t of ['ROAD', 'WALL', 'STAIR UP', 'GROUND FLOOR PLAN', '|', "20'"]) expect(roomName(t)).toBeNull()
  })
  it('joins a name written over two lines', () => {
    const { raster, walls } = plan()
    expect(understand([at('Bed', 90, 100), at('room 2', 90, 111)], walls, raster).labels).toEqual([{ x: 90, y: 100, text: 'Bedroom 2' }])
  })
  it('works out the scale when sizes agree, and ignores one that does not', () => {
    const { raster, walls } = plan()
    // Inside widths: left room 103 px, right rooms 103 px.
    const texts = [at('BED ROOM', 90, 80), at('5.15 x 8.55', 90, 88), at('KITCHEN', 200, 60), at('5.15 x 4.15', 200, 68), at('99 m', 150, 20)]
    expect(understand(texts, walls, raster).metresPerPixel! * 20).toBeCloseTo(1, 1)
  })
  it('gives no scale from too little', () => {
    const { raster, walls } = plan()
    expect(understand([at('BED ROOM', 90, 80), at("20", 150, 20, true)], walls, raster).metresPerPixel).toBeNull()
  })
  it('takes the use and the floor from the drawing', () => {
    const { raster, walls } = plan()
    expect(understand([at('BED ROOM', 90, 80), at('GROUND FLOOR PLAN', 150, 240)], walls, raster).settings).toEqual({ use: 'apartment', floor: 'ground', storeys: 1 })
    // A shop on the ground floor of an office tower does not make it a shop.
    expect(understand([at('SHOP 1', 90, 80), at('OFFICE TOWER: GROUND FLOOR PLAN', 150, 240)], walls, raster).settings.use).toBe('office')
    expect(roomName('LIFTS')).toEqual({ text: 'Lifts', open: true })
  })
  it('does not read a door in a slanted wall as wider than it is', () => {
    const w = 400, h = 400, ink = new Uint8Array(w * h), wall = new Uint8Array(w * h)
    const dot = (x: number, y: number) => { for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) ink[(y + b) * w + x + a] = wall[(y + b) * w + x + a] = 1 }
    // A 14 m wide triangle at 20 pixels to the metre, with a 1.7 m door halfway down its sloping side.
    for (let i = 0; i <= 280; i++) { dot(60, 60 + i); dot(60 + i, 340); if (Math.abs(i - 140) > 12) dot(60 + i, 60 + i) }
    const doors = buildModel(wall, { w, h, ink }, 0.05, 'ground')!.exits.filter((e) => e.kind === 'door')
    expect(doors).toHaveLength(1)
    expect(doors[0].width).toBeGreaterThan(1.2)
    expect(doors[0].width).toBeLessThan(2.4)
  })
  it('divides one open space between two names and keeps its area', () => {
    const { raster, walls } = plan()
    const one = buildModel(walls, raster, 0.05, 'ground', [], [{ x: 95, y: 70 }])!, two = buildModel(walls, raster, 0.05, 'ground', [], [{ x: 95, y: 70 }, { x: 95, y: 190 }])!
    expect(two.rooms.length).toBe(one.rooms.length + 1)
    expect(two.area).toBeCloseTo(one.area, 1)
  })
})
