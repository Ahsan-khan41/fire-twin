import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate } from 'react-router'
import type { Attempt } from '../../server/engineer'
import { api } from '../api'
import { analyse, analysisKey, versions, type Analysis, type Design, type RiskMap, type RoomRisk } from '../core/risk'
import { applyPatch, check, people as headcount } from '../core/rules'
import { FIRES, type FireSize } from '../core/sim'
import type { Patch } from '../core/types'
import { usePlan, type Ctx } from '../PlanLayout'
import { clock, CrowdNote, useTitle } from '../parts'
import { Pool } from '../pool'
import { Engineer } from './Engineer'
import { amount, FireView, MapView } from './RiskStage'

type View = 'before' | 'after' | 'fire' | 'compare' | 'ai'

export function RiskPage() {
  const ctx = usePlan()
  if (!ctx.drawn) return <Navigate to={`/plans/${ctx.plan.id}/setup`} replace />
  return <Risk {...ctx} drawn={{ model: ctx.drawn, settings: ctx.work.settings }} />
}

function Risk({ plan, work, drawn: made, update, flush }: Omit<Ctx, 'drawn'> & { drawn: Design }) {
  useTitle(`Risk, ${plan.name}`)
  const { model, settings } = made
  const drawn = useMemo(() => ({ model, settings }), [model, settings])
  const chosen = work.patches as Patch[]
  const now = useMemo(() => versions(drawn, chosen), [drawn, chosen])
  const key = useMemo(() => analysisKey(drawn, now.patches, work.size), [drawn, now, work.size])

  const [saved, setSaved] = useState<Analysis | null | undefined>()
  const [running, setRunning] = useState<{ done: number; total: number; rooms: RoomRisk[] } | null>(null)
  const [error, setError] = useState('')
  const [view, setView] = useState<View>('before')
  const [focus, setFocus] = useState<number>()
  const pool = useRef<Pool | null>(null)
  const timer = useRef(0)
  useEffect(() => {
    api.risk(plan.id).then(setSaved, (e) => { setSaved(null); setError(e.message) })
    return () => { pool.current?.close(); clearTimeout(timer.current) }
  }, [plan.id])

  const a = saved?.key === key ? saved : null
  const show = (v: View) => { clearTimeout(timer.current); setView(v) }

  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const aiDesign = useMemo(() => attempt && attempt.patches.reduce((d, p) => applyPatch(d.model, d.settings, p), drawn), [attempt, drawn])
  const drawnKey = useMemo(() => analysisKey(drawn, [], work.size), [drawn, work.size])
  const keyOf = (q: Attempt) => analysisKey(drawn, q.patches, work.size)

  const start = async () => {
    setError(''); setView('before'); setFocus(undefined); setAttempt(null)
    setRunning({ done: 0, total: 1, rooms: [] })
    const p = new Pool()
    pool.current = p
    try {
      const found = await analyse(drawn, chosen, work.size, async (job) => {
        const s = await p.run(job)
        setRunning((r) => r && { ...r, done: r.done + 1 })
        return s
      }, {
        total: (total) => setRunning((r) => r && { ...r, total }),
        room: (q) => setRunning((r) => r && { ...r, rooms: [...r.rooms, q] }),
      })
      setSaved(found); setFocus(found.before.worst)
      timer.current = window.setTimeout(() => setView('fire'), 3500) // time to read the map before the fire plays
      await flush()
      await api.saveRisk(plan.id, found).catch((e) => setError(`This result is not saved. ${e.message}`))
    } catch (e) { setError((e as Error).message) } finally { p.close(); setRunning(null) }
  }

  const use = (patches: Patch[], d: Design) => {
    const left = check(d.model, d.settings).filter((f) => f.level === 'critical' || f.level === 'fix').length
    update({ patches: patches as typeof work.patches, toFix: left })
  }
  const useAttempt = (q: Attempt) => {
    // The AI's design was burned with the same people, so its map takes the place of the old "after" map.
    const next = { ...a!, key: keyOf(q), after: q.map, patches: q.patches }
    setSaved(next)
    use(q.patches, aiDesign && attempt === q ? aiDesign : q.patches.reduce((d, p) => applyPatch(d.model, d.settings, p), drawn))
    show('compare')
    api.saveRisk(plan.id, next).catch((e) => setError(`This result is not saved. ${e.message}`))
  }

  const top = a ? Math.max(worst(a.before).lost, worst(a.after).lost, attempt ? worst(attempt.map).lost : 0) : Math.max(0, ...(running?.rooms ?? []).map((r) => r.lost))
  const deadliest = a && worst(a.before)
  const afterTitle = chosen.length ? 'Your fixes' : 'Suggested fixes'
  const takes = useMemo(() => {
    const one = { title: 'As drawn', design: drawn }
    return view === 'compare' ? [one, { title: afterTitle, design: now.after }] : [one]
  }, [view === 'compare', drawn, now, afterTitle])
  const isMap = view === 'before' || view === 'after' || view === 'ai' || !a

  return (
    <main>
      <section className="stage">
        {isMap
          ? <MapView design={a && view === 'ai' && aiDesign ? aiDesign : a && view === 'after' ? now.after : drawn}
              rooms={a ? (view === 'ai' && attempt ? attempt.map : view === 'after' ? a.after : a.before).rooms : running?.rooms ?? NONE} top={top} focus={view === 'before' ? focus : undefined} />
          : <FireView takes={takes} fire={deadliest!} size={work.size} />}
        {a && <div className="switch" role="group" aria-label="View">
          {([['before', 'Map as drawn'], ['after', 'Map after fixes'], ['fire', 'Deadliest fire'], ['compare', 'Before and after'], ...(attempt ? [['ai', `AI design ${attempt.n}`]] : [])] as [View, string][]).map(([v, l]) =>
            <button key={v} aria-pressed={view === v} className={view === v ? 'on' : ''} onClick={() => show(v)}>{l}</button>)}
        </div>}
      </section>
      <aside>
        <div className="row"><h2>Find the deadliest fire</h2>{a && !running && <button className="link" onClick={start}>Run again</button>}</div>
        {!a && <>
          <p className="hint">Starts a fire in every room, one at a time, and measures how many people do not get out. Then it tests each fix against the worst one.</p>
          {saved && !running && <p className="hint">The plan or its fixes changed since the last run, so that result no longer applies.</p>}
          <label>Fire type<select value={work.size} disabled={!!running} onChange={(e) => update({ size: e.target.value as FireSize })}>{Object.entries(FIRES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
          {running
            ? <div className="progress" role="status"><progress max={running.total} value={running.done} /><span>Burn {running.done} of {running.total}</span></div>
            : <button className="primary" disabled={saved === undefined} onClick={start}>Burn every room</button>}
        </>}
        {error && <p className="error" role="alert">{error}</p>}
        {a && deadliest && <>
          <div className="result">
            <p><b>{model.rooms[deadliest.room].name}</b> is the deadliest place for a fire to start.</p>
            <dl>
              <div><dt>As drawn</dt><dd className={a.base.lost ? 'bad' : 'good'}>{amount(a.base.lost)}</dd></div>
              <div><dt>{afterTitle}</dt><dd className={same(a).lost ? 'bad' : 'good'}>{amount(same(a).lost)}</dd></div>
            </dl>
            <p className="hint">People who do not get out, of {a.people}, for a fire in that room.</p>
            <CrowdNote people={headcount(model, settings)} />
          </div>
          <h2>What each fix does alone</h2>
          <ol className="ranked">{a.fixes.map((f, i) => <li key={i}><span>{f.label}{!f.required && <small>Not required by code</small>}{f.clear !== null && <small>Everyone out in {clock(f.clear)}</small>}</span><b>{effect(a.base.lost, f.lost, a.base.clear, f.clear)}</b></li>)}</ol>
          {a.unmeasured.length > 0 && <p className="hint">Also needed, but not measured by a burn: {a.unmeasured.map((t) => t.replace(/:? \d+ needed$/, '').toLowerCase()).join('; ')}.</p>}
          {!chosen.length && a.patches.length > 0 && <button className="primary" onClick={() => use(a.patches, now.after)}>Use all required fixes</button>}
          <Engineer drawn={drawn} runKey={drawnKey} size={work.size} before={a.before} shown={view === 'ai' ? attempt : null}
            inUse={(q) => chosen.length > 0 && keyOf(q) === key} onShow={(q) => { setAttempt(q); show('ai') }} onUse={useAttempt} />
          <h2>Every room</h2>
          <table className="rooms">
            <thead><tr><th>Fire starts in</th><th>As drawn</th><th>{afterTitle}</th></tr></thead>
            <tbody>{[...a.before.rooms].sort((p, q) => q.lost - p.lost).map((r) => {
              const later = a.after.rooms.find((q) => q.room === r.room)!
              return <tr key={r.room} className={focus === r.room ? 'on' : ''} onClick={() => { setFocus(r.room); if (!isMap) show('before') }}>
                <td><button className="link">{model.rooms[r.room].name}</button></td><td className={r.lost ? 'bad' : 'good'}>{amount(r.lost)}</td><td className={later.lost ? 'bad' : 'good'}>{amount(later.lost)}</td></tr>
            })}</tbody>
          </table>
          <p className="hint">Averages of 3 burns per room, and 5 for each fix. A replay shows one of them. This compares designs. It does not predict a real fire.</p>
        </>}
      </aside>
    </main>
  )
}

const NONE: RoomRisk[] = []
const worst = (m: RiskMap) => m.rooms.find((r) => r.room === m.worst)!
/** The deadliest fire as drawn, after the fixes */
const same = (a: Analysis) => a.after.rooms.find((r) => r.room === a.before.worst)!

function effect(before: number, after: number, t0: number | null, t1: number | null) {
  const d = before - after
  if (Math.abs(d) >= 0.05) return `${amount(Math.abs(d))} ${d > 0 ? 'fewer' : 'more'}`
  if (t0 !== null && t1 !== null && Math.abs(t0 - t1) >= 1) return `Out ${clock(Math.abs(t0 - t1))} ${t1 < t0 ? 'sooner' : 'later'}`
  return 'No change'
}
