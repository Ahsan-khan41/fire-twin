// Safety symbols, drawn once and used both on the 3D model and in the list beside it.
import type { EquipmentType } from './core/types'

export type SymbolType = EquipmentType | 'exit' | 'newExit'
interface Shape { d: string; stroke?: number }
export const SYMBOLS: Record<SymbolType, { name: [string, string]; color: string; shapes: Shape[] }> = {
  exit: { name: ['Exit', 'Exits'], color: '#166534', shapes: [{ d: 'M5 3h9v18H5z', stroke: 1.8 }, { d: 'M10 12h10M16.500 8.500 20 12l-3.500 3.500', stroke: 1.8 }] },
  newExit: { name: ['New exit', 'New exits'], color: '#16a34a', shapes: [{ d: 'M5 3h9v18H5z', stroke: 1.8 }, { d: 'M10 12h10M16.500 8.500 20 12l-3.500 3.500', stroke: 1.8 }] },
  sign: {
    name: ['Exit sign', 'Exit signs'], color: '#0b9a4a',
    shapes: [{ d: 'M15 2.600a1.900 1.900 0 1 0 .01 0z' }, { d: 'M13.500 8.200 11 13.500l3.800 2.700-.8 5M11 13.500l-2.200 3.300-4.300.2M13.500 8.200 9 9l-1.800 3.200M13.500 8.200l2.300 3.300 3.200.2', stroke: 2.1 }],
  },
  extinguisher: {
    name: ['Fire extinguisher', 'Fire extinguishers'], color: '#d92020',
    shapes: [{ d: 'M8.500 11a3.500 3.500 0 0 1 7 0v9a1.500 1.500 0 0 1-1.500 1.500h-4A1.500 1.500 0 0 1 8.500 20z' }, { d: 'M11 4.500h2V8h-2zM10 2.500h7v1.800h-7z' }, { d: 'M10.500 5C7 5 5.500 7 5.500 10.500V14', stroke: 1.6 }],
  },
  light: { name: ['Emergency light', 'Emergency lights'], color: '#b77900', shapes: [{ d: 'M4 12h16v6H4zM4.500 7.500a3 3 0 1 1 6 0 3 3 0 0 1-6 0zM13.500 7.500a3 3 0 1 1 6 0 3 3 0 0 1-6 0z' }] },
  callpoint: { name: ['Alarm call point', 'Alarm call points'], color: '#b91c1c', shapes: [{ d: 'M4 4h16v16H4z', stroke: 1.8 }, { d: 'M12 8.500a3.500 3.500 0 1 0 .01 0z' }] },
  detector: { name: ['Smoke detector', 'Smoke detectors'], color: '#4b5563', shapes: [{ d: 'M4 6h16l-2.500 5h-11z' }, { d: 'M8 14.500c1.300 1.200 2.700-1.200 4 0s2.700-1.200 4 0M8 18.500c1.300 1.200 2.700-1.200 4 0s2.700-1.200 4 0', stroke: 1.6 }] },
  sprinkler: { name: ['Sprinkler', 'Sprinklers'], color: '#2563c9', shapes: [{ d: 'M11 3h2v5h-2zM7.500 8h9v2.200h-9z' }, { d: 'M8.500 13 6 19M12 13v7M15.500 13l2.500 6', stroke: 1.8 }] },
}

export function Symbol({ type, size = 24 }: { type: SymbolType; size?: number }) {
  const s = SYMBOLS[type]
  return (
    <svg width={size} height={size} viewBox="-4 -4 32 32" aria-hidden>
      <rect x="-4" y="-4" width="32" height="32" rx="7" fill={s.color} />
      {s.shapes.map((p) => <path key={p.d} d={p.d} fill={p.stroke ? 'none' : '#fff'} stroke={p.stroke ? '#fff' : 'none'} strokeWidth={p.stroke} strokeLinecap="round" strokeLinejoin="round" />)}
    </svg>
  )
}

/** The same symbol on a canvas, for use on the 3D model */
export function symbolCanvas(type: SymbolType, square = false) {
  const c = document.createElement('canvas'), s = SYMBOLS[type]
  c.width = c.height = 128
  const q = c.getContext('2d')!
  if (!square) { q.fillStyle = '#fff'; q.beginPath(); q.roundRect(0, 0, 128, 128, 32); q.fill() }
  q.fillStyle = s.color
  q.beginPath(); q.roundRect(square ? 0 : 7, square ? 0 : 7, square ? 128 : 114, square ? 128 : 114, square ? 0 : 26); q.fill()
  q.translate(19, 19); q.scale(3.75, 3.75)
  q.fillStyle = q.strokeStyle = '#fff'; q.lineCap = q.lineJoin = 'round'
  for (const p of s.shapes) {
    const path = new Path2D(p.d)
    if (p.stroke) { q.lineWidth = p.stroke; q.stroke(path) } else q.fill(path)
  }
  return c
}
