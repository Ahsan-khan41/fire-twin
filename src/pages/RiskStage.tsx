// The 3D side of the risk page: a building coloured by risk, and one fire replayed in one or two designs.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ClipControls, count, useClip } from '../clip'
import type { Design, RoomRisk } from '../core/risk'
import { people as headcount } from '../core/rules'
import { FRAME, type FireSize, type Result } from '../core/sim'
import { usePlan } from '../PlanLayout'
import { clock } from '../parts'
import { Pool } from '../pool'
import { Viewer } from '../Viewer'

const STEPS = ['#cfe6d6', '#f3e3a1', '#f2b56b', '#e27a45', '#c9372c']
/** `top` is the worst result being shown, so both versions of a design share one scale */
const color = (lost: number, top: number) => (lost < 0.05 ? STEPS[0] : STEPS[Math.min(4, 1 + Math.floor((lost / Math.max(1, top)) * 3.999))])
/** Whole people from 10 up, one decimal below */
export const amount = (v: number) => (v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10))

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
      <div className="legend"><span>People not getting out, by where the fire starts</span><div>0 {STEPS.map((c) => <i key={c} style={{ background: c }} />)} {amount(Math.max(1, top))}</div></div>
    </>
  )
}

interface Take { title: string; design: Design }

/** Burns the same fire, with the same people, in each design and plays them on one clock. */
export function FireView({ takes, fire, size }: { takes: Take[]; fire: { x: number; y: number }; size: FireSize }) {
  const [results, setResults] = useState<Result[] | null>(null)
  const [failed, setFailed] = useState(false)
  const { x, y } = fire
  useEffect(() => {
    const pool = new Pool(takes.length)
    setResults(null); setFailed(false)
    Promise.all(takes.map(({ design: d }) => pool.burn({ ...d, people: headcount(d.model, d.settings), fire: { x, y }, size }, 0)))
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
  const clip = useClip(end, (t) => viewers.current.forEach((v) => v.setTime(t)))
  useEffect(() => {
    const made = takes.map((q, i) => {
      const v = new Viewer(hosts.current[i]!)
      v.setScene({ ...q.design, walls, imgW: drawing.raster.w, imgH: drawing.raster.h })
      v.setResult(results[i])
      return v
    })
    if (made.length === 2) made[0].follow(made[1])
    viewers.current = made
    return () => { viewers.current = []; made.forEach((v) => v.dispose()) }
  }, [takes, results, walls, drawing])
  return (
    <>
      <div className={`takes n${takes.length}`}>
        {takes.map((q, i) => {
          const c = count(results[i], clip.t)
          return (
            <div key={i}>
              <div className="view" ref={(el) => { hosts.current[i] = el }} />
              <div className="hud">
                <b>{q.title}</b>
                <ul className="tally">
                  <li className="out"><b>{c[2]}</b> out</li>
                  <li className="in"><b>{c[0] + c[1]}</b> still inside</li>
                  <li className="down"><b>{c[3]}</b> overcome</li>
                </ul>
              </div>
            </div>
          )
        })}
      </div>
      <div className="dock"><span className="clock">{clock(clip.t)}</span><ClipControls clip={clip} /></div>
    </>
  )
}
