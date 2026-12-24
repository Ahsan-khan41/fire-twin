// Makes sense of the words on a floor plan: room names, sizes, the scale and which floor it is.
import { bounds, type Raster } from './plan'
import type { Settings } from './types'

/** A line of writing, with the middle of it in image pixels */
export interface Text { x: number; y: number; text: string; /** Read from very small writing, so likely to have wrong characters */ rough?: boolean; sure?: boolean }
export interface Label { x: number; y: number; text: string; /** Porch, lawn or shaft: open to the sky, so not floor space */ open?: boolean }
export interface Reading { labels: Label[]; /** Words that may be room names */ others: Label[]; metresPerPixel: number | null; unit: 'm' | 'ft'; settings: Partial<Settings> }

const FOOT = 0.3048

/** Words found on plans, written as they should be shown. Spelling on drawings is loose, so several map to one name. */
const NAMES: [RegExp, string][] = [
  [/^(m(aster|\.)?\s*)bed\s*r(oo)?m?$/, 'Master bedroom'], [/^bed\s*(r(oo)?m?)?$/, 'Bedroom'], [/^din+ing(\s*(room|hall|area))?$/, 'Dining room'],
  [/^(drg|drawing|drwg|draw)\.?\s*(room|rm|hall)?$/, 'Drawing room'], [/^living(\s*(room|hall|area))?$/, 'Living room'], [/^(tv\s*)?lounge$/, 'Lounge'],
  [/^family(\s*(room|hall))?$/, 'Family room'], [/^guest(\s*room)?$/, 'Guest room'], [/^(kit|kitchen)\.?$/, 'Kitchen'], [/^pantry$/, 'Pantry'],
  [/^(bath|bath\s*room|att\.?\s*bath)$/, 'Bath'], [/^(toilet|toi|w\.?\s*c\.?|lav(atory)?|wash\s*room|rest\s*room)$/, 'Toilet'], [/^powder(\s*room)?$/, 'Powder room'],
  [/^(puja|pooja|mandir)(\s*room)?$/, 'Puja'], [/^prayer(\s*room)?$/, 'Prayer room'], [/^store?(\s*r(oo)?m)?$/, 'Store'], [/^laundry$/, 'Laundry'], [/^dress(ing)?(\s*room)?$/, 'Dressing room'],
  [/^study(\s*room)?$/, 'Study'], [/^office(\s*(room|area))?$/, 'Office'], [/^open\s*office$/, 'Open office'], [/^training(\s*room)?$/, 'Training room'], [/^(conference|meeting|board)(\s*room)?$/, 'Meeting room'], [/^reception$/, 'Reception'],
  [/^lobby$/, 'Lobby'], [/^(corridor|passage|hall\s*way)$/, 'Corridor'], [/^hall$/, 'Hall'], [/^foyer$/, 'Foyer'], [/^entr(y|ance)(\s*hall)?$/, 'Entrance'], [/^garage$/, 'Garage'],
  [/^shop$/, 'Shop'], [/^show\s*room$/, 'Showroom'], [/^coffee\s*shop$/, 'Coffee shop'], [/^cafe$/, 'Cafe'], [/^food\s*court$/, 'Food court'], [/^canteen$/, 'Canteen'],
  [/^(lift|elevator)\s*lobby$/, 'Lift lobby'], [/^service\s*lobby$/, 'Service lobby'], [/^stitching(\s*hall)?$/, 'Stitching hall'], [/^cutting(\s*hall)?$/, 'Cutting hall'], [/^checking$/, 'Checking'], [/^packing$/, 'Packing'],
  [/^warehouse$/, 'Warehouse'], [/^fabric\s*store$/, 'Fabric store'], [/^sample\s*room$/, 'Sample room'], [/^electrical$/, 'Electrical'], [/^mechanical$/, 'Mechanical'], [/^staff\s*room$/, 'Staff room'],
  [/^mall$/, 'Mall'], [/^stair(s|case|well)?$/, 'Stair'], [/^server(\s*room)?$/, 'Server room'], [/^class\s*room$/, 'Classroom'], [/^library$/, 'Library'], [/^lab(oratory)?$/, 'Laboratory'], [/^utility$/, 'Utility'],
]
const OPEN: [RegExp, string][] = [
  [/^(lifts?|elevators?)(\s*shafts?)?$/, 'Lifts'],
  [/^o\.?\s*[tli1]?\.?\s*s\.?$/, 'Open shaft'], [/^(duct|shaft|open\s*to\s*sky)$/, 'Open shaft'], [/^(atrium|void|lobby|open)\s*(below|to\s*below)$|^void$/, 'Open to below'], [/^(car\s*)?porch$/, 'Porch'], [/^(car\s*)?parking$/, 'Parking'],
  [/^(.*\bwide\s+)?(lawn|garden)$/, 'Lawn'], [/^(terrace|balcony|verandah?|court\s*yard|sit\s*out|patio)$/, ''],
]
/** Words safe to correct when one letter is wrong. Short ones that are close to another word, such as hall and wall, are left out. */
const WORDS = 'bedroom toilet kitchen dining drawing living lounge puja pooja porch balcony terrace verandah corridor passage office lobby laundry bathroom washroom parking garage reception pantry dressing conference classroom'.split(' ')
const oneOff = (a: string, b: string) => {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)
}
const spell = (s: string) => s.replace(/[a-z]{4,}/g, (w) => (WORDS.includes(w) ? w : WORDS.find((q) => oneOff(w, q)) ?? w))

const NOT_A_ROOM = /\b(up|down|dn|stairs?|plan|floor|scale|north|road|street|wide|door|window|drawing|sheet|project|proposed|section|elevation|title|date|drawn)\b/i
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** Lengths such as 11'-0", 6'-1½", 20', 3.6 or 3600, in metres. Null when it is not a length. */
export function length(text: string): number | null {
  const t = text.replace(/[’‘`´]/g, "'").replace(/[”“]|''/g, '"').replace(/\s+/g, '')
  const f = t.match(/^(\d{1,3})'-?(?:(\d{1,2})?(?:-?([½¼¾])|-?(\d)\/(\d))?"?)?$/)
  if (f) {
    const part = f[3] ? { '½': 0.5, '¼': 0.25, '¾': 0.75 }[f[3]]! : f[4] ? Number(f[4]) / Number(f[5]) : 0
    const inches = Number(f[2] ?? 0) + part
    return inches < 12 ? (Number(f[1]) + inches / 12) * FOOT : null
  }
  const m = t.match(/^(\d{1,3}\.\d{1,2})m?$/) ?? t.match(/^(\d{1,2})m$/)
  if (m) return Number(m[1])
  const mm = t.match(/^(\d{3,5})(mm)?$/)
  return mm ? Number(mm[1]) / 1000 : null
}

/** Two lengths with a cross between them, such as 11'-0"X11'-0" */
export function size(text: string): [number, number] | null {
  const p = text.split(/\s*[xX×*]\s*/)
  if (p.length !== 2) return null
  const a = length(p[0]), b = length(p[1])
  return a && b && a > 0.5 && b > 0.5 && a < 100 && b < 100 ? [a, b] : null
}

/** The name to show for a line of writing, or null when it does not name a space */
export function roomName(text: string): { text: string; open: boolean } | null {
  const t = text.toLowerCase().replace(/[^a-z0-9.\s-]/g, ' ').replace(/\s+/g, ' ').trim()
  const n = t.match(/^(.*?[a-z.])[\s-]*(\d{1,2})$/), base = (n ? n[1] : t).trim(), tail = n ? ` ${n[2]}` : ''
  // As written first, so a name that is right is never changed.
  for (const b of [base, spell(base)]) for (const [list, open] of [[NAMES, false], [OPEN, true]] as const) for (const [re, name] of list) if (re.test(b)) return { text: (name || capital(b)) + tail, open }
  return null
}

/** Lengths a badly read size could stand for: "12'-40°XT7-10%°" is most likely 12'-4" by 7'-10". Null when there are not two. */
export function roughSizes(text: string): number[][] | null {
  const m = [...text.replace(/[oO]/g, '0').matchAll(/(\d{1,3})\D{1,3}(\d{1,2})/g)]
  if (m.length !== 2) return null
  return m.map(([, f, i]) => {
    const out: number[] = []
    // A 7 is often a badly read foot mark, and the last digit a badly read half.
    for (const ft of f.endsWith('7') && f.length > 1 ? [f, f.slice(0, -1)] : [f]) for (const inch of [i, i[0]]) if (Number(inch) < 12) out.push((Number(ft) + Number(inch) / 12) * FOOT)
    return out.filter((v) => v > 0.6 && v < 30)
  })
}

/** Puts names and sizes together, then works out the scale by comparing the written sizes with the drawing. */
export function understand(texts: Text[], walls: Uint8Array, r: Raster): Reading {
  const labels: Label[] = [], others: Label[] = [], gap = Math.max(r.w, r.h) * 0.05
  const used = new Set<Text>()
  for (const t of texts) {
    if (t.rough || used.has(t)) continue
    // A name can run over two lines, such as "Bed" above "room 2".
    const next = texts.find((q) => !q.rough && q !== t && q.y > t.y && q.y - t.y < gap && Math.abs(q.x - t.x) < gap / 2 && /^room\b/i.test(q.text) && roomName(`${t.text} ${q.text}`))
    const name = roomName(next ? `${t.text} ${next.text}` : t.text)
    if (next && name) used.add(next)
    if (name) labels.push({ x: t.x, y: t.y, text: name.text, ...(name.open ? { open: true } : {}) })
    else if (t.sure !== false && /^[a-z][a-z ]{3,28}$/i.test(t.text) && !NOT_A_ROOM.test(t.text)) others.push({ x: t.x, y: t.y, text: capital(t.text.toLowerCase()) })
  }
  // A size belongs to the name just above it.
  const guesses: Guess[] = []
  texts.forEach((t) => {
    const exact = size(t.text), sides = exact?.map((v) => [v]) ?? (t.rough ? roughSizes(t.text) : null)
    if (!sides) return
    const near = labels.filter((l) => t.y > l.y && t.y - l.y < gap && Math.abs(t.x - l.x) < gap * 1.5).sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y))[0]
    if (near) guesses.push(...fromRoom(near, labels.indexOf(near), sides, walls, r))
  })
  guesses.push(...fromOutside(texts, walls, r))
  const feet = texts.filter((t) => /\d\s*['’]/.test(t.text)).length, metric = texts.filter((t) => /^\d+(\.\d+)?\s*m$|^\d{4,5}$/.test(t.text)).length
  const all = texts.map((t) => t.text.toLowerCase()).join(' \n '), names = labels.map((l) => l.text).join(' ')
  const settings: Partial<Settings> = {}
  if (/ground\s*floor/.test(all)) { settings.floor = 'ground'; settings.storeys = 1 }
  else if (/(first|second|third|fourth|typical|upper|1st|2nd|3rd)\s*(upper\s*)?floor/.test(all)) settings.floor = 'upper'
  // The title often says what the building is; otherwise the rooms do.
  const title = all.match(/\b(apartment|office|school|factory|mall)s?\b[^\n]*\bfloor\s*plan/)?.[1]
  if (title) settings.use = title === 'mall' ? 'shop' : (title as Settings['use'])
  else if (/bedroom/i.test(names)) settings.use = 'apartment'
  else if (/Stitching|Cutting|Warehouse|Packing/.test(names)) settings.use = 'factory'
  else if (/Mall|Food court/.test(names)) settings.use = 'shop'
  else if (/Classroom/.test(names)) settings.use = 'school'
  else if (/Office|Meeting room/i.test(names)) settings.use = 'office'
  else if (/Shop/.test(names)) settings.use = 'shop'
  return { labels, others, metresPerPixel: agree(guesses), unit: feet > metric ? 'ft' : 'm', settings }
}

/** One possible scale, and what it was read from */
interface Guess { k: number; from: string }

function fromRoom(l: Label, n: number, sides: number[][], walls: Uint8Array, r: Raster): Guess[] {
  const X = Math.round(l.x), Y = Math.round(l.y), reach = Math.max(r.w, r.h) * 0.05
  const clear = (x: number, y: number) => x >= 0 && y >= 0 && x < r.w && y < r.h && !walls[y * r.w + x]
  const run = (x: number, y: number, dx: number, dy: number) => { let c = 0; while (clear(x, y)) { x += dx; y += dy; c++ } return x < 0 || y < 0 || x >= r.w || y >= r.h ? NaN : c }
  // One line across a room can pass through a door, so several are measured, each way from the name.
  const spans = (dx: number, dy: number) => {
    const out = new Set<number>()
    for (const way of [1, -1]) for (let q = 0; q < reach; q++) {
      const x = X + dy * q * way, y = Y + dx * q * way
      if (!clear(x, y)) break
      const v = run(x, y, dx, dy) + run(x, y, -dx, -dy) - 1
      if (v > 5) out.add(v)
    }
    return [...out]
  }
  return [spans(1, 0), spans(0, 1)].flatMap((all, i) => all.flatMap((p) => sides[i].map((v) => ({ k: v / p, from: `${n}${'wh'[i]}` }))))
}

/** The overall width or height, written beside the building in line with its middle */
function fromOutside(texts: Text[], walls: Uint8Array, r: Raster): Guess[] {
  const b = bounds(walls, r.w, r.h)
  if (!b) return []
  const W = b.x1 - b.x0, H = b.y1 - b.y0
  return texts.flatMap((t) => {
    // The mark after a number is easily lost, so a bare one could be feet or metres. The room sizes settle which.
    const v = length(t.text), bare = t.text.match(/^\D{0,2}(\d{1,3})\D{0,2}$/), all = (v ? [v] : bare ? [Number(bare[1]) * FOOT, Number(bare[1])] : []).filter((q) => q >= 2)
    if ((t.y < b.y0 || t.y > b.y1) && Math.abs(t.x - (b.x0 + b.x1) / 2) < W * 0.05) return all.map((q) => ({ k: q / W, from: 'across' }))
    if ((t.x < b.x0 || t.x > b.x1) && Math.abs(t.y - (b.y0 + b.y1) / 2) < H * 0.05) return all.map((q) => ({ k: q / H, from: 'down' }))
    return []
  })
}

/** The scale most readings agree on. Null unless at least three separate ones do, or both overall dimensions. */
function agree(guesses: Guess[]): number | null {
  let best: Guess[] = [], score = 0
  for (const g of guesses) {
    const near = guesses.filter((q) => Math.abs(q.k / g.k - 1) < 0.04), n = new Set(near.map((q) => q.from)).size
    if (n > score) { score = n; best = near }
  }
  const outside = best.filter((g) => g.from === 'across' || g.from === 'down')
  if (score < 3 && new Set(outside.map((g) => g.from)).size < 2) return null
  // The overall dimension is the longest, so it is the most exact.
  const use = (outside.length ? outside : best).map((g) => g.k).sort((a, b) => a - b)
  return use[Math.floor(use.length / 2)]
}
