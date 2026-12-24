import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import type { BurnSummary } from '../../server/schema'
import { api, type Recording } from '../api'
import { FRAME, type Result } from '../core/sim'
import { usePlan } from '../PlanLayout'
import { BURN_NOTE, BurnTable, clock, Notice, useTitle } from '../parts'
import { Viewer } from '../Viewer'

export function BurnPage() {
  const { plan } = usePlan()
  const { burnId } = useParams()
  const [burns, setBurns] = useState<BurnSummary[]>([])
  const [rec, setRec] = useState<{ id: string; data: Recording } | null>(null)
  const [error, setError] = useState<{ status?: number; message: string } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setError(null)
    Promise.all([api.recording(plan.id, burnId!), api.burns(plan.id)])
      .then(([data, list]) => { if (live) { setRec({ id: burnId!, data }); setBurns(list) } }, (e) => { if (live) setError(e) })
    return () => { live = false }
  }, [plan.id, burnId, tries])
  const burn = burns.find((b) => b.id === burnId)
  useTitle(burn ? `Burn ${burn.n}, ${plan.name}` : plan.name)
  if (error) return <Notice title={error.status === 404 ? 'Burn not found' : 'This burn could not be opened'} text={error.message} retry={error.status === 404 ? undefined : () => setTries(tries + 1)} />
  return (
    <main>
      {rec?.id === burnId ? <Replay key={burnId} rec={rec!.data} design={`/plans/${plan.id}/design`} /> : <section className="stage"><p className="loading">Opening burn…</p></section>}
      <aside>
        <h2>{burn ? `Burn ${burn.n}: ${burn.label}` : 'Burn'}</h2>
        <BurnTable burns={burns} current={burnId} />
        <p className="hint">{BURN_NOTE}</p>
        <Link className="button primary" to={`/plans/${plan.id}/design`}>Fix it or burn it again</Link>
      </aside>
    </main>
  )
}

function Replay({ rec, design }: { rec: Recording; design: string }) {
  const { drawing } = usePlan()
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(4)
  const r = rec.result, s = r.summary, end = (r.frames - 1) * FRAME
  const now = useRef(0)

  useEffect(() => {
    const v = new Viewer(host.current!)
    viewer.current = v
    v.setScene({ model: rec.model, settings: rec.settings, walls: rec.walls, imgW: drawing.raster.w, imgH: drawing.raster.h, plan: drawing.canvas })
    v.setResult(r)
    return () => v.dispose()
  }, [rec, r, drawing])
  useEffect(() => {
    if (!playing) return
    let raf = 0, last = performance.now(), ui = 0
    const tick = (ms: number) => {
      now.current = Math.min(end, now.current + Math.min(0.1, Math.max(0, ms - last) / 1000) * speed)
      last = ms
      viewer.current?.setTime(now.current)
      if (ms - ui > 90) { ui = ms; setT(now.current) }
      if (now.current >= end) { setT(end); setPlaying(false); return }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, end])
  const seek = (v: number) => { now.current = v; setT(v); viewer.current?.setTime(v) }

  const live = count(r, t)
  return (
    <section className="stage">
      <div ref={host} className="view" />
      <div className="hud">
        <div className="time"><b>{clock(t)}</b><span>since the fire started</span></div>
        <ul className="tally">
          <li className="out"><b>{live[2]}</b> out</li>
          <li className="in"><b>{live[0] + live[1]}</b> still inside</li>
          <li className="down"><b>{live[3]}</b> overcome</li>
        </ul>
        <ul className="events">
          {([[s.detected, 'Alarm sounds'], [s.sprinkler, 'Sprinklers open'], [s.exitLost, 'Smoke blocks a way out'], [s.clear, 'Everyone is out']] as [number | null, string][])
            .filter(([at]) => at !== null).sort((a, b) => a[0]! - b[0]!).map(([at, l]) => <li key={l} className={t >= at! ? 'past' : ''}><button onClick={() => seek(at!)}>{clock(at!)}</button> {l}</li>)}
        </ul>
      </div>
      <div className="dock">
        <button className="round" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (t >= end) seek(0); setPlaying(!playing) }}><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden><path d={playing ? 'M3 2h3v10H3zM8 2h3v10H8z' : 'M3.500 1.500v11l9-5.500z'} /></svg></button>
        <input type="range" aria-label="Time" min="0" max={end} step="0.5" value={t} onChange={(e) => { setPlaying(false); seek(Number(e.target.value)) }} />
        <select aria-label="Speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[1, 2, 4, 8].map((v) => <option key={v} value={v}>{v}×</option>)}</select>
        <Link className="button" to={design}>Back to design</Link>
      </div>
    </section>
  )
}

function count(r: Result, t: number) {
  const f = Math.min(r.frames - 1, Math.floor(t / FRAME)), out = [0, 0, 0, 0]
  for (let p = 0; p < r.nPeople; p++) out[r.state[f * r.nPeople + p]]++
  return out
}
