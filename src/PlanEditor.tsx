import { useEffect, useRef, useState } from 'react'
import type { Drawing } from './load'
import { WINDOW } from './core/hollow'
import type { Model } from './core/types'

export type Tool = 'pick' | 'scale' | 'erase' | 'wall' | 'stair' | 'space' | 'name'
export interface Edit { type: 'erase' | 'wall' | 'stair' | 'space'; x0: number; y0: number; x1: number; y1: number }
export interface Line { x0: number; y0: number; x1: number; y1: number }

const ROOM = ['#dbe7f5', '#e9e4f2', '#deeee6', '#f3ebdd', '#dfeaec', '#efe3e4', '#e4e8ee', '#e9eddc']

export function PlanEditor(p: {
  length: (metres: number) => string
  drawing: Drawing; walls: Uint8Array; model: Model | null; tool: Tool; scale: Line
  onEdit: (e: Edit) => void; onScale: (l: Line) => void; onToggle: (id: string) => void; onName: (at: { x: number; y: number }) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [drag, setDrag] = useState<Line | null>(null)
  const { drawing: d, walls, model } = p

  useEffect(() => {
    const c = ref.current!, x = c.getContext('2d')!
    c.width = d.canvas.width; c.height = d.canvas.height
    x.globalAlpha = 0.45
    x.drawImage(d.canvas, 0, 0)
    x.globalAlpha = 1
    const u = Math.max(c.width, c.height) / 900 // drawing unit that stays readable at any image size
    if (model) {
      const g = model.grid, s = g.cell / g.mPerPx
      x.globalCompositeOperation = 'multiply'
      for (let i = 0; i < g.room.length; i++) if (g.room[i] >= 0) {
        x.fillStyle = ROOM[g.room[i] % ROOM.length]
        // Whole pixels, so neighbouring cells leave no grid lines
        const i0 = i % g.w, j0 = Math.floor(i / g.w), x0 = Math.round(g.px0 + i0 * s), y0 = Math.round(g.py0 + j0 * s)
        x.fillRect(x0, y0, Math.round(g.px0 + (i0 + 1) * s) - x0, Math.round(g.py0 + (j0 + 1) * s) - y0)
      }
      x.globalCompositeOperation = 'source-over'
    }
    for (let y = 0; y < c.height; y++) for (let a = 0; a < c.width; a++) if (walls[y * c.width + a]) {
      const s = a, kind = walls[y * c.width + a]
      x.fillStyle = kind === WINDOW ? '#6aaede' : '#25272b'
      while (a < c.width && walls[y * c.width + a] === kind) a++
      x.fillRect(s, y, a - s, 1)
      a--
    }
    if (model) {
      const g = model.grid
      const X = (m: number) => m / g.mPerPx + g.px0, Y = (m: number) => m / g.mPerPx + g.py0
      x.textAlign = 'center'; x.textBaseline = 'middle'
      x.font = `600 ${11 * u}px system-ui`
      const tag = (t: string, a: number, b: number, color: string) => {
        const w = x.measureText(t).width + 14 * u
        x.fillStyle = '#fffffff2'; x.beginPath(); x.roundRect(a - w / 2, b - 8 * u, w, 16 * u, 4 * u); x.fill()
        x.fillStyle = color; x.fillText(t, a, b + 0.5 * u)
      }
      for (const r of model.rooms) tag(r.name, X((r.at ?? r).x), Y((r.at ?? r).y), '#1d4ed8')
      for (const o of model.outside ?? []) tag(o.name, X(o.x), Y(o.y), '#62666d')
      for (const q of model.doors) {
        x.fillStyle = '#64748b'
        x.beginPath(); x.arc(X(q.x), Y(q.y), 3.5 * u, 0, 7); x.fill()
      }
      for (const e of model.exits) {
        x.fillStyle = e.open ? '#1a7a42' : e.kind === 'stair' ? '#4b5057' : '#6f737b'
        x.strokeStyle = x.fillStyle
        if (e.rect) { x.lineWidth = 2 * u; x.strokeRect(X(e.rect.x), Y(e.rect.y), e.rect.w / g.mPerPx, e.rect.h / g.mPerPx) }
        const t = e.open ? `${e.kind === 'stair' ? 'Stair' : 'Exit'} ${p.length(e.width)}` : e.kind === 'stair' ? `Stair ${p.length(e.width)}` : 'Not an exit'
        x.font = `600 ${11 * u}px system-ui`
        const w = x.measureText(t).width + 12 * u
        x.beginPath(); x.roundRect(X(e.x) - w / 2, Y(e.y) - 9 * u, w, 18 * u, 9 * u); x.fill()
        x.fillStyle = '#fff'; x.fillText(t, X(e.x), Y(e.y) + 0.5 * u)
      }
    }
    const line = (l: Line, color: string) => {
      x.strokeStyle = color; x.lineWidth = 3 * u
      x.beginPath(); x.moveTo(l.x0, l.y0); x.lineTo(l.x1, l.y1); x.stroke()
      x.fillStyle = color
      for (const [a, b] of [[l.x0, l.y0], [l.x1, l.y1]]) { x.beginPath(); x.arc(a, b, 5 * u, 0, 7); x.fill() }
    }
    if (p.tool === 'scale' && !drag) line(p.scale, '#ea580c')
    if (drag) {
      if (p.tool === 'scale' || p.tool === 'wall') line(drag, '#ea580c')
      else {
        x.fillStyle = p.tool === 'erase' ? 'rgba(220,38,38,.25)' : 'rgba(21,128,61,.25)'
        x.fillRect(drag.x0, drag.y0, drag.x1 - drag.x0, drag.y1 - drag.y0)
      }
    }
  }, [d, walls, model, drag, p.tool, p.scale, p.length])

  const at = (e: React.PointerEvent) => {
    const b = ref.current!.getBoundingClientRect()
    return { x: ((e.clientX - b.left) / b.width) * d.canvas.width, y: ((e.clientY - b.top) / b.height) * d.canvas.height }
  }
  const snap = (l: Line): Line => {
    const dx = Math.abs(l.x1 - l.x0), dy = Math.abs(l.y1 - l.y0)
    return dx > dy * 8 ? { ...l, y1: l.y0 } : dy > dx * 8 ? { ...l, x1: l.x0 } : l
  }
  return (
    <canvas
      ref={ref} className={`plan tool-${p.tool}`}
      onPointerDown={(e) => {
        const q = at(e)
        if (p.tool === 'name') { if (model) p.onName(q); return }
        if (p.tool === 'space') { if (model) p.onEdit({ type: 'space', x0: q.x, y0: q.y, x1: q.x, y1: q.y }); return }
        if (p.tool === 'pick') {
          if (!model) return
          const g = model.grid
          const hit = model.exits.map((x) => ({ id: x.id, r: Math.hypot(x.x / g.mPerPx + g.px0 - q.x, x.y / g.mPerPx + g.py0 - q.y) })).sort((a, b) => a.r - b.r)[0]
          if (hit && hit.r < d.canvas.width * 0.03) p.onToggle(hit.id)
          return
        }
        e.currentTarget.setPointerCapture(e.pointerId)
        setDrag({ x0: q.x, y0: q.y, x1: q.x, y1: q.y })
      }}
      onPointerMove={(e) => { if (drag) { const q = at(e); setDrag({ ...drag, x1: q.x, y1: q.y }) } }}
      onPointerUp={() => {
        if (!drag) return
        const l = p.tool === 'scale' || p.tool === 'wall' ? snap(drag) : drag
        setDrag(null)
        if (Math.hypot(l.x1 - l.x0, l.y1 - l.y0) < 6) return
        if (p.tool === 'scale') p.onScale(l)
        else p.onEdit({ type: p.tool as Edit['type'], ...l })
      }}
    />
  )
}
