import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import type { BurnSummary } from '../../server/schema'
import { api, type Recording } from '../api'
import { ClipControls, count, useClip } from '../clip'
import { FRAME } from '../core/sim'
import { usePlan } from '../PlanLayout'
import { BURN_NOTE, BurnTable, CrowdNote, clock, Notice, useTitle } from '../parts'
import { useSound } from '../sound'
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
      {rec?.id === burnId ? <Replay key={burnId} rec={rec!.data} back={`/plans/${plan.id}`} /> : <section className="stage"><p className="loading">Opening burn…</p></section>}
      <aside>
        <h2>{burn ? `Burn ${burn.n}: ${burn.label}` : 'Burn'}</h2>
        <BurnTable burns={burns} current={burnId} />
        {burn && <CrowdNote people={burn.people} />}
        <p className="hint">{BURN_NOTE}</p>
        <Link className="button primary" to={`/plans/${plan.id}`}>Back to the result</Link>
      </aside>
    </main>
  )
}

function Replay({ rec, back }: { rec: Recording; back: string }) {
  const { drawing } = usePlan()
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const r = rec.result, s = r.summary
  const clip = useClip((r.frames - 1) * FRAME, (t) => viewer.current?.setTime(t))
  const { t, seek } = clip
  const sound = useSound(t, clip.playing, [s])

  useEffect(() => {
    const v = new Viewer(host.current!)
    viewer.current = v
    v.setScene({ model: rec.model, settings: rec.settings, walls: rec.walls, imgW: drawing.raster.w, imgH: drawing.raster.h, badges: true })
    v.setResult(r)
    return () => v.dispose()
  }, [rec, r, drawing])
  const live = count(r, t)
  return (
    <section className="stage">
      <div ref={host} className="view" />
      <div className="hud">
        <div className="time"><b>{clock(t)}</b><span>since the fire started</span></div>
        <ul className="tally">
          <li className="out"><b>{live[2]}</b> got out</li>
          <li className="in"><b>{live[0] + live[1]}</b> still inside</li>
          <li className="down"><b>{live[3]}</b> collapsed</li>
        </ul>
        <ul className="events">
          {([[s.detected, 'Alarm sounds'], [s.sprinkler, 'Sprinklers open'], [s.exitLost, 'Smoke blocks a way out'], [s.clear, 'Everyone is out']] as [number | null, string][])
            .filter(([at]) => at !== null).sort((a, b) => a[0]! - b[0]!).map(([at, l]) => <li key={l} className={t >= at! ? 'past' : ''}><button onClick={() => seek(at!)}>{clock(at!)}</button> {l}</li>)}
        </ul>
      </div>
      <div className="dock">
        <ClipControls clip={clip} />
        {sound}
        <Link className="button" to={back}>Back to the result</Link>
      </div>
    </section>
  )
}
