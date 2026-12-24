// The 3D side of the result: the building with its equipment, the building coloured by risk, and one fire replayed in one or two designs.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ClipControls, count, useClip } from '../clip'
import type { Design, RoomRisk } from '../core/risk'
import { people as headcount, type Place } from '../core/rules'
import { FRAME, type FireSize, type Result } from '../core/sim'
import type { Model } from '../core/types'
import { usePlan } from '../PlanLayout'
import { clock } from '../parts'
import { Pool } from '../pool'
import { Symbol, SYMBOLS, type SymbolType } from '../icons'
import { useSound } from '../sound'
import { Viewer } from '../Viewer'

const STEPS = ['#cfe6d6', '#f3e3a1', '#f2b56b', '#e27a45', '#c9372c']
/** `top` is the worst result being shown, so both versions of a design share one scale */
const color = (lost: number, top: number) => (lost < 0.05 ? STEPS[0] : STEPS[Math.min(4, 1 + Math.floor((lost / Math.max(1, top)) * 3.999))])
/** Whole people from 10 up, one decimal below */
export const amount = (v: number) => (v >= 10 ? Math.round(v).toLocaleString('en') : String(Math.round(v * 10) / 10))

const Icon = ({ d }: { d: string }) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>

/** Move, turn, zoom and reset, for one view or for two that move together */
function Moves({ viewers, low }: { viewers: () => Viewer[]; low?: boolean }) {
  const [picked, setPicked] = useState(Viewer.hand)
  const [held, setHeld] = useState(false)
  const hand = picked || held
  const drag = (on: boolean) => { Viewer.hand = on; setPicked(on); viewers().forEach((v) => v.setHand(on)) }
  const all = useRef(viewers)
  all.current = viewers
  // Holding the space bar lends the hand. Letting go gives back the tool that was picked.
  useEffect(() => {
    let down = false, tabbed = false
    const hold = (on: boolean) => { down = on; setHeld(on); all.current().forEach((v) => v.setHand(on || Viewer.hand)) }
    const press = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed = true
      if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey) return
      if (down) return e.preventDefault()
      const t = e.target as HTMLElement
      // Space still types in a field, and still presses a button that was reached with the Tab key.
      if (t.matches('textarea, input:not([type=range]), [contenteditable]') || (tabbed && t.matches('button, a, summary, select'))) return
      e.preventDefault()
      hold(true)
    }
    const lift = (e: KeyboardEvent) => { if (e.code === 'Space' && down) { e.preventDefault(); hold(false) } }
    const mouse = () => { tabbed = false }, leave = () => { if (down) hold(false) }
    window.addEventListener('keydown', press); window.addEventListener('keyup', lift)
    window.addEventListener('pointerdown', mouse, true); window.addEventListener('blur', leave)
    return () => {
      window.removeEventListener('keydown', press); window.removeEventListener('keyup', lift)
      window.removeEventListener('pointerdown', mouse, true); window.removeEventListener('blur', leave)
    }
  }, [])
  // Two views follow each other, so moving the first moves both.
  const first = (f: (v: Viewer) => void) => () => { const v = viewers()[0]; if (v) f(v) }
  return (
    <div className={`moves ${low ? 'low' : ''}`} role="group" aria-label="Move the view">
      <button aria-pressed={hand} className={hand ? 'on' : ''} title="Move: drag to slide the building. Or hold the space bar." aria-label="Move" onClick={() => drag(true)}><Icon d="M8 13V5.500a1.500 1.500 0 0 1 3 0V12m0-7.500v-1a1.500 1.500 0 0 1 3 0V12m0-6.500a1.500 1.500 0 0 1 3 0V12m0-3.500a1.500 1.500 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.500a6 6 0 0 1-4.700-2.200L4.300 14.500a1.500 1.500 0 0 1 2.300-1.900L8 14" /></button>
      <button aria-pressed={!hand} className={hand ? '' : 'on'} title="Turn: drag to spin and tilt" aria-label="Turn" onClick={() => drag(false)}><Icon d="M20 11A8 8 0 0 0 5.500 7.500L3 10m0-6v6h6M4 13a8 8 0 0 0 14.500 3.500L21 14m0 6v-6h-6" /></button>
      <button title="Zoom in" aria-label="Zoom in" onClick={first((v) => v.zoom(0.65))}><Icon d="M12 5v14M5 12h14" /></button>
      <button title="Zoom out" aria-label="Zoom out" onClick={first((v) => v.zoom(1.5))}><Icon d="M5 12h14" /></button>
      <button title="Show the whole building" aria-label="Show the whole building" onClick={first((v) => v.frameAll())}><Icon d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></button>
    </div>
  )
}

export function MapView({ design, rooms, top, focus }: { design: Design; rooms: RoomRisk[]; top: number; focus?: number }) {
  const { drawing, walls } = usePlan()
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  useEffect(() => { const v = new Viewer(host.current!); viewer.current = v; return () => v.dispose() }, [])
  useEffect(() => {
    viewer.current!.setScene({ ...design, walls, imgW: drawing.raster.w, imgH: drawing.raster.h, cutaway: true })
  }, [design, walls, drawing])
  useEffect(() => {
    viewer.current!.setHeat(rooms.map((r) => ({ ...r, color: color(r.lost, top), text: amount(r.lost), strong: r.room === focus })))
  }, [design, rooms, top, focus])
  return (
    <>
      <div ref={host} className="view" />
      <Moves low viewers={() => (viewer.current ? [viewer.current] : [])} />
      <div className="legend"><span>People not out after 8 minutes, by where the fire starts</span><div>0 {STEPS.map((c) => <i key={c} style={{ background: c }} />)} {amount(Math.max(1, top))}</div></div>
    </>
  )
}

/** `seed` is the run whose figures are on the page. Without it, the worst of several runs is shown. */
interface Take { title: string; design: Design; seed?: number }

/** Burns the same fire in each design and plays them on one clock. */
export function FireView({ takes, fire, size }: { takes: Take[]; fire: { x: number; y: number }; size: FireSize }) {
  const [results, setResults] = useState<Result[] | null>(null)
  const [failed, setFailed] = useState(false)
  const { x, y } = fire
  useEffect(() => {
    const pool = new Pool(takes.length)
    setResults(null); setFailed(false)
    Promise.all(takes.map(({ design: d, seed }) => pool.burn({ ...d, people: headcount(d.model, d.settings), fire: { x, y }, size }, seed)))
      .then((b) => setResults(b.map((q) => q.result)), () => setFailed(true))
      .finally(() => pool.close())
    return () => pool.close()
  }, [takes, x, y, size])
  if (failed) return <p className="loading">This fire could not be calculated.</p>
  if (!results || results.length !== takes.length) return <p className="loading">Preparing the fire…</p>
  return <Playback takes={takes} results={results} />
}

function Playback({ takes, results }: { takes: Take[]; results: Result[] }) {
  const { drawing, walls } = usePlan()
  const hosts = useRef<(HTMLDivElement | null)[]>([])
  const viewers = useRef<Viewer[]>([])
  const end = useMemo(() => (Math.max(...results.map((r) => r.frames)) - 1) * FRAME, [results])
  const box = useRef<HTMLDivElement>(null)
  // A wide building gets more room with the two one above the other.
  const [stacked, setStacked] = useState(false)
  const clip = useClip(end, (t) => viewers.current.forEach((v) => v.setTime(t)))
  const sound = useSound(clip.t, clip.playing, results.map((r) => r.summary))
  useLayoutEffect(() => {
    const r = takes[0].design.model.rooms, X = r.map((q) => q.x), Y = r.map((q) => q.y)
    const w = Math.max(...X) - Math.min(...X) + 5, d = (Math.max(...Y) - Math.min(...Y) + 5) * 0.85
    const choose = () => {
      const { clientWidth: W, clientHeight: V } = box.current!
      // Under 640 the counts no longer fit side by side.
      setStacked(takes.length === 2 && (W < 640 || Math.min(W / w, (V - 360) / 2 / d) > Math.min(W / 2 / w, (V - 248) / d)))
    }
    choose()
    const seen = new ResizeObserver(choose)
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [takes])
  useEffect(() => {
    const made = takes.map((q, i) => {
      const v = new Viewer(hosts.current[i]!), roomy = box.current!.clientWidth >= 640
      if (takes.length === 2) v.margin = stacked ? (i ? { top: roomy ? 100 : 60, bottom: 92 } : { top: roomy ? 156 : 116, bottom: 12 }) : { top: 156, bottom: 92 }
      v.setScene({ ...q.design, walls, imgW: drawing.raster.w, imgH: drawing.raster.h, badges: true })
      v.setResult(results[i])
      return v
    })
    if (made.length === 2) made[0].follow(made[1])
    viewers.current = made
    return () => { viewers.current = []; made.forEach((v) => v.dispose()) }
  }, [takes, results, walls, drawing, stacked])
  return (
    <>
      <div ref={box} className={`takes n${takes.length} ${stacked ? 'stacked' : ''}`}>
        {takes.map((q, i) => {
          const c = count(results[i], clip.t)
          return (
            <div key={i}>
              <div className="view" ref={(el) => { hosts.current[i] = el }} />
              <div className="panel"><div className="hud">
                <b>{q.title}</b>
                <ul className="tally">
                  <li className="out"><b>{c[2].toLocaleString('en')}</b> got out</li>
                  <li className="in"><b>{(c[0] + c[1]).toLocaleString('en')}</b> still inside</li>
                  <li className="down"><b>{c[3].toLocaleString('en')}</b> collapsed</li>
                </ul>
              </div>
              <Gear design={q.design} result={results[i]} t={clip.t} onFind={(kind) => { const v = viewers.current[i], at = v?.source(kind); if (at) v.look([at]) }} /></div>
            </div>
          )
        })}
      </div>
      <Moves viewers={() => viewers.current} />
      <div className="dock"><span className="clock">{clock(clip.t)}</span><ClipControls clip={clip} />{sound}</div>
    </>
  )
}

/** What one design has against fire. The alarm and sprinklers light up when they go off, and a click shows where. */
function Gear({ design: { model, settings }, result: { summary }, t, onFind }: { design: Design; result: Result; t: number; onFind: (kind: 'alarm' | 'sprinkler') => void }) {
  const on = (at: number | null) => at !== null && t >= at
  const chip = (kind: 'alarm' | 'sprinkler', has: boolean, at: number | null, [none, ready, going]: string[]) => (
    <button className={on(at) ? `going ${kind}` : has ? '' : 'none'} disabled={!on(at)} aria-label={on(at) ? `${going} since ${clock(at!)}. Show me where` : undefined} onClick={() => onFind(kind)}>
      <Symbol type={kind === 'alarm' ? 'callpoint' : 'sprinkler'} size={22} />{on(at) ? <>{going} <em>{clock(at!)}</em></> : has ? ready : none}</button>)
  return (
    <div className="gear">
      {chip('alarm', settings.alarm || settings.sprinklers, summary.detected, ['No alarm', 'Alarm ready', 'Alarm ringing'])}
      {chip('sprinkler', settings.sprinklers, summary.sprinkler, ['No sprinklers', 'Sprinklers ready', 'Sprinklers on'])}
      {(['extinguisher', 'sign', 'light'] as const).map((k) => { const n = model.equipment.filter((e) => e.type === k).length, l = `${n || 'No'} ${SYMBOLS[k].name[n === 1 ? 0 : 1].toLowerCase()}`; return <span key={k} className={n ? '' : 'none'} title={l} aria-label={l}><Symbol type={k} size={22} />{n}</span> })}
    </div>
  )
}

type At = { x: number; y: number }
const onPlan = (m: Model, t: SymbolType): At[] =>
  t === 'exit' || t === 'newExit' ? m.exits.filter((e) => e.open && !!e.added === (t === 'newExit')) : m.equipment.filter((e) => e.type === t)

/** The building with its exits and equipment. Clicking the floor picks a place to start a fire. */
export function ModelView({ design, marker, spot, onSpot, onBurn }: { design: Design; marker: Place | null; spot: At | null; onSpot: (p: At) => void; onBurn: () => void }) {
  const { drawing, walls } = usePlan(), { model } = design
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const [shown, setShown] = useState<SymbolType | null>(null)
  useEffect(() => { const v = new Viewer(host.current!); viewer.current = v; return () => v.dispose() }, [])
  useEffect(() => { viewer.current!.setScene({ ...design, walls, imgW: drawing.raster.w, imgH: drawing.raster.h, cutaway: true, badges: true, list: true }) }, [design, walls, drawing])
  useEffect(() => { setShown(null) }, [marker])
  useEffect(() => {
    const v = viewer.current!, at = shown ? onPlan(model, shown) : marker?.at ?? []
    v.setMarker(at, shown ? undefined : marker?.name, shown ? undefined : marker?.route)
    v.look(shown ? at : [...at, ...(marker?.route ?? [])])
  }, [shown, marker, model])
  useEffect(() => {
    const v = viewer.current!, g = model.grid
    v.setFire(spot)
    v.onFloor = (x, y) => { if (g.inside[Math.floor(y / g.cell) * g.w + Math.floor(x / g.cell)]) onSpot({ x, y }) }
  }, [spot, model, onSpot])
  const rows = (Object.keys(SYMBOLS) as SymbolType[]).map((t) => ({ t, n: onPlan(model, t).length })).filter((r) => r.n)
  return (
    <>
      <div ref={host} className="view" />
      {rows.length > 0 && <div className="key">
        <b>On this design</b>
        {rows.map(({ t, n }) => <button key={t} aria-pressed={shown === t} className={shown === t ? 'on' : ''} title="Point these out on the model" onClick={() => setShown(t === shown ? null : t)}><Symbol type={t} /><span>{SYMBOLS[t].name[n === 1 ? 0 : 1]}</span><em>{n}</em></button>)}
      </div>}
      <Moves viewers={() => (viewer.current ? [viewer.current] : [])} />
      <div className="dock"><span className="tip">{spot ? 'The fire starts at the marker. Click the floor to move it.' : 'Want to try a fire of your own? Click the floor where it starts.'}</span>{spot && <button className="burn" onClick={onBurn}>Burn it here</button>}</div>
    </>
  )
}
