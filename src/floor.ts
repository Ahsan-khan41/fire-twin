// Draws the building's floor from what was read off the plan, so the 3D model does not need the uploaded picture.
import type { Model } from './core/types'

const FLOORS = ['#efe9df', '#e8ebee', '#ece6e0', '#e6ece6', '#eee9e3', '#e7e8ee']
const made = new WeakMap<Int16Array, HTMLCanvasElement>()

/** Room floors at the drawing's own resolution, transparent outside the building */
export function floorCanvas({ grid: g }: Model, walls: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const old = made.get(g.room)
  if (old) return old
  const room = new Int16Array(w * h).fill(-1), s = g.cell / g.mPerPx
  let edge: number[] = []
  for (let y = 0; y < h; y++) {
    const cy = Math.floor((y + 0.5 - g.py0) / s)
    if (cy < 0 || cy >= g.h) continue
    for (let x = 0; x < w; x++) {
      const cx = Math.floor((x + 0.5 - g.px0) / s), i = y * w + x
      if (cx < 0 || cx >= g.w || walls[i]) continue
      const r = g.room[cy * g.w + cx]
      if (r >= 0) { room[i] = r; edge.push(i) }
    }
  }
  // The grid is coarser than the walls, so carry each floor on to the wall face.
  for (let k = 0; k < s * 1.6; k++) {
    const next: number[] = []
    for (const i of edge) for (const j of [i % w ? i - 1 : -1, (i + 1) % w ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < room.length && room[j] < 0 && !walls[j]) { room[j] = room[i]; next.push(j) }
    edge = next
  }
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const q = c.getContext('2d')!, img = q.createImageData(w, h)
  const rgb = FLOORS.map((f) => [1, 3, 5].map((k) => parseInt(f.slice(k, k + 2), 16)))
  // Under the walls too, so no gap shows along their edges
  for (let i = 0; i < room.length; i++) {
    const r = room[i] >= 0 ? room[i] : walls[i] ? 0 : -1
    if (r >= 0) img.data.set([...rgb[r % rgb.length], 255], i * 4)
  }
  q.putImageData(img, 0, 0)
  made.set(g.room, c)
  return c
}
