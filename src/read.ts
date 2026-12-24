// Reads the writing on a drawing. This happens on this computer; Claude also reads it when AI is turned on.
import { api } from './api'
import { roomName, roughSizes, size, understand, type Reading, type Text } from './core/labels'
import { bounds, type Raster } from './core/plan'
import type { Model } from './core/types'
import type { Drawing } from './load'
import type { Verdict } from '../server/verify'

export interface PlanReading extends Reading { by: 'app' | 'claude'; /** Why Claude could not be used, if it was meant to be */ note?: string }

export async function readDrawing(d: Drawing, walls: Uint8Array, planId: string): Promise<PlanReading> {
  let note: string | undefined
  if ((await api.ai().catch(() => ({ on: false }))).on) {
    try {
      const r = understand(await withClaude(d, planId), walls, d.raster)
      if (r.labels.length) return { ...r, by: 'claude' }
      note = 'The AI found no room names, so this computer read the drawing instead.'
    } catch (e) { note = `${(e as Error).message} This computer read the drawing instead.` }
  }
  // A PDF or SVG usually carries its own text, which beats reading it off the picture.
  const own = d.texts?.filter((t) => roomName(t.text)).length ? d.texts! : null
  return { ...understand(own ?? (await onDevice(d, walls)), walls, d.raster), by: 'app', note }
}

function scaled(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, k: number, pad = 0) {
  const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true })!
  c.width = Math.round(sw * k) + pad * 2; c.height = Math.round(sh * k) + pad * 2
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height)
  x.imageSmoothingQuality = 'high'
  x.drawImage(src, sx, sy, sw, sh, pad, pad, c.width - pad * 2, c.height - pad * 2)
  return c
}

/** Stays within the size every Claude model sees unresized, so positions come back in the same pixels. */
function fit(w: number, h: number) {
  let k = Math.min(3, 1540 / Math.max(w, h))
  while (Math.ceil((w * k) / 28) * Math.ceil((h * k) / 28) > 1568) k *= 0.98
  return k
}

async function withClaude(d: Drawing, planId: string): Promise<Text[]> {
  const { width: w, height: h } = d.canvas, c = scaled(d.canvas, 0, 0, w, h, fit(w, h))
  const texts = await api.read(planId, { image: c.toDataURL('image/png').split(',')[1], w: c.width, h: c.height })
  return texts.map((t) => ({ text: t.text, x: (t.x / c.width) * w, y: (t.y / c.height) * h }))
}

export async function onDevice(d: Drawing, walls: Uint8Array): Promise<Text[]> {
  const { createWorker, PSM } = await import('tesseract.js')
  const w = await createWorker('eng', 1, { workerPath: '/ocr/worker/worker.min.js', corePath: '/ocr/core', langPath: '/ocr/lang', workerBlobURL: false, cacheMethod: 'none' })
  try {
    type Line = Text & { h: number; w: number }
    const long = Math.max(d.canvas.width, d.canvas.height), out: Line[] = [], sizes: Line[] = []
    // Small writing is read at two sizes, because each misses words the other finds.
    for (const k of long < 900 ? [4, 6] : [Math.min(3, 3600 / long)]) {
      await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
      const { data } = await w.recognize(scaled(d.canvas, 0, 0, d.canvas.width, d.canvas.height, k), {}, { blocks: true, text: false })
      for (const l of data.blocks?.flatMap((b) => b.paragraphs.flatMap((p) => p.lines)) ?? []) {
        const text = l.text.trim(), b = l.bbox, t = { text, x: (b.x0 + b.x1) / 2 / k, y: (b.y0 + b.y1) / 2 / k, w: (b.x1 - b.x0) / k, h: (b.y1 - b.y0) / k }
        const known = roomName(text)
        if (!known && !size(text) && /^\W{0,2}\d{1,2}\W{1,2}\d/.test(text)) { sizes.push({ ...t, rough: true }); continue }
        if (l.confidence < (known ? 40 : 60) || out.some((o) => Math.hypot(o.x - t.x, o.y - t.y) < Math.max(o.h, t.h) * 1.5)) continue
        out.push({ ...t, sure: l.confidence >= 85 })
      }
    }
    // The sizes under the names are smaller still, so each is cut out and read on its own.
    await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
    const clean = writing(d.raster), extra: Text[] = []
    const line = async (x: number, y: number, hw: number, hh: number) => {
      const b = inkBox(d.raster, clean, x - hw, y - hh, x + hw, y + hh)
      if (!b) return
      const pad = 3, sw = b.x1 - b.x0 + pad * 2, sh = b.y1 - b.y0 + pad * 2
      for (const px of [42, 60]) {
        const { data } = await w.recognize(scaled(d.canvas, b.x0 - pad, b.y0 - pad, sw, sh, Math.min(12, Math.max(1, px / (b.y1 - b.y0 + 1))), 40))
        if (/\d/.test(data.text)) extra.push({ x, y, text: data.text.trim(), rough: true })
        else if (roomName(data.text) && !extra.some((e) => e.x === x && e.y === y)) extra.push({ x, y, text: data.text.trim() })
      }
    }
    for (const t of out.filter((o) => roomName(o.text)).slice(0, 40)) await line(t.x, t.y + t.h * 2.1, Math.max(t.w * 0.75, t.h * 7), t.h * 1.1)
    // A size with no name above it: the name is probably touching it, and was read as part of it or missed.
    const tall = out.filter((o) => roomName(o.text)).map((o) => o.h).sort((a, b) => a - b), one = tall[Math.floor(tall.length / 2)] ?? 0
    for (const t of one ? sizes : []) {
      const y = t.y - t.h / 2 + (t.h > one * 1.6 ? one * 0.5 : -one * 0.6), near = [...out, ...extra].filter((o) => roomName(o.text))
      if (!near.some((o) => Math.abs(o.y - y) < one * 2.5 && Math.abs(o.x - t.x) < t.w)) await line(t.x, y, t.w * 0.6, one * 0.55)
    }
    // The width of the whole building is written above or below it, in the middle.
    const b = bounds(walls, d.raster.w, d.raster.h)
    if (b) {
      const reach = Math.max(12, (b.y1 - b.y0) * 0.09), mx = (b.x0 + b.x1) / 2
      await line(mx, Math.max(reach / 2, b.y0 - reach / 2 - 2), (b.x1 - b.x0) * 0.08, reach / 2)
    }
    return [...out, ...sizes, ...extra]
  } finally { await w.terminate() }
}

/** Ink that belongs to small separate marks: letters and digits, not walls or lines */
function writing({ w, h, ink }: Raster): Uint8Array {
  const out = new Uint8Array(w * h), seen = new Uint8Array(w * h), most = Math.max(w, h) * 0.045
  for (let s = 0; s < ink.length; s++) if (ink[s] && !seen[s]) {
    const c = [s]; seen[s] = 1
    let x0 = w, x1 = 0, y0 = h, y1 = 0
    for (let k = 0; k < c.length; k++) {
      const x = c[k] % w, y = (c[k] / w) | 0
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, j = Y * w + X
        if (X >= 0 && Y >= 0 && X < w && Y < h && ink[j] && !seen[j]) { seen[j] = 1; c.push(j) }
      }
    }
    if (Math.max(x1 - x0, y1 - y0) < most && y1 - y0 >= 1) for (const i of c) out[i] = 1
  }
  return out
}

function inkBox({ w, h }: Raster, m: Uint8Array, ax: number, ay: number, bx: number, by: number) {
  let x0 = w, x1 = -1, y0 = h, y1 = -1
  for (let y = Math.max(0, Math.floor(ay)); y <= Math.min(h - 1, by); y++) for (let x = Math.max(0, Math.floor(ax)); x <= Math.min(w - 1, bx); x++) if (m[y * w + x]) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  return x1 < 0 || y1 - y0 < 3 ? null : { x0, x1, y0, y1 }
}

/** Shows Claude the drawing with every possible way out labelled. Positions come back in the drawing's own pixels. */
export async function checkExits(d: Drawing, m: Model, floor: 'ground' | 'upper', planId: string): Promise<Verdict> {
  const { width: w, height: h } = d.canvas, k = fit(w, h), c = scaled(d.canvas, 0, 0, w, h, k), q = c.getContext('2d')!, g = m.grid
  const marks = m.exits.slice(0, 300)
  q.font = '600 13px sans-serif'; q.textAlign = 'center'; q.textBaseline = 'middle'
  for (const e of marks) {
    const x = (e.x / g.mPerPx + g.px0) * k, y = (e.y / g.mPerPx + g.py0) * k, half = q.measureText(e.id).width / 2 + 5
    // Beside the opening, joined by a line, so the drawing under it stays visible.
    const ly = y < c.height / 2 ? Math.max(12, y - 26) : Math.min(c.height - 12, y + 26)
    q.strokeStyle = q.fillStyle = '#d0021b'; q.lineWidth = 2
    q.beginPath(); q.arc(x, y, 5, 0, 7); q.moveTo(x, y); q.lineTo(x, ly); q.stroke()
    q.fillRect(x - half, ly - 10, half * 2, 20)
    q.fillStyle = '#fff'; q.fillText(e.id, x, ly)
  }
  const v = await api.verify(planId, { image: c.toDataURL('image/png').split(',')[1], w: c.width, h: c.height, floor, marks: marks.map(({ id, kind, width, open }) => ({ id, kind, width, open })) })
  return { ...v, missed: v.missed.map((q) => ({ ...q, x: (q.x / c.width) * w, y: (q.y / c.height) * h })) }
}
