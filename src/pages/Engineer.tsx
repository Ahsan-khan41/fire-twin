// The AI engineer panel: the off-by-default switch, the live list of designs it tests, and its conclusion.
import { useEffect, useRef, useState } from 'react'
import type { Attempt, EngineerEvent } from '../../server/engineer'
import type { EngineerRun } from '../../server/schema'
import { api } from '../api'
import { analysisKey, mapRisk, OLD_MEASURE, type Design, type RiskMap } from '../core/risk'
import { applyPatch } from '../core/rules'
import type { FireSize } from '../core/sim'
import { usePlan } from '../PlanLayout'
import { Compare } from '../parts'
import { Pool } from '../pool'
import { amount } from './Stage'

const worst = (m: RiskMap) => m.rooms.find((r) => r.room === m.worst)!

export function Engineer({ drawn, runKey, size, before, shown, inUse, onShow, onUse }: {
  drawn: Design; runKey: string; size: FireSize; before: RiskMap
  shown: Attempt | null; inUse: (a: Attempt) => boolean; onShow: (a: Attempt, clicked?: boolean) => void; onUse: (a: Attempt) => void
}) {
  const { plan, drawing } = usePlan()
  const [on, setOn] = useState<boolean | null>(null)
  const [run, setRun] = useState<EngineerRun | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [doing, setDoing] = useState('')
  const [error, setError] = useState('')
  const stop = useRef<AbortController | null>(null)
  useEffect(() => {
    api.ai().then((r) => setOn(r.on), (e) => setError(e.message))
    api.engineerRun(plan.id).then((r) => setRun((now) => now ?? r), () => {})
    return () => stop.current?.abort()
  }, [plan.id])
  const toggle = (v: boolean) => { setError(''); api.setAi(v).then((r) => setOn(r.on), (e) => setError(e.message)) }

  // Designs found before the way of counting changed are burned again here, which needs no AI.
  useEffect(() => {
    if (!run || run.key === runKey || run.key !== analysisKey(drawn, [], size, OLD_MEASURE)) return
    const pool = new Pool()
    let live = true
    setDoing('Burning the AI’s designs again')
    void (async () => {
      const attempts: Attempt[] = []
      for (const a of run.attempts) attempts.push({ ...a, map: await mapRisk(a.patches.reduce((d, p) => applyPatch(d.model, d.settings, p), drawn), size, pool.run) })
      if (live) setRun({ ...run, key: runKey, attempts })
    })().catch(() => {}).finally(() => { pool.close(); if (live) setDoing('') })
    return () => { live = false; pool.close(); setDoing('') }
  }, [run, runKey, drawn, size])

  // The AI knows rooms by number too. People know them by name.
  const plain = (t: string) => t.replace(/\*\*|__|^#+ /gm, '').replace(/\bRoom (\d+)\b/g, (all, n) => drawn.model.rooms[Number(n) - 1]?.name ?? all)
  const start = async () => {
    const c = new AbortController()
    stop.current = c
    let now: EngineerRun = { key: runKey, attempts: [], summary: '', best: null, cost: 0, createdAt: '' }
    setError(''); setNotes([]); setDoing('Studying the plan'); setRun(now)
    const change = (v: Partial<EngineerRun>) => { now = { ...now, ...v }; setRun(now) }
    try {
      await api.engineer(plan.id, { design: drawn, size, image: picture(drawing.canvas, drawn) }, (e: EngineerEvent) => {
        if (e.type === 'testing') setDoing(`Testing: ${e.idea}`)
        else if (e.type === 'rejected') { setNotes((n) => [...n, `${e.idea}: ${e.reason}`]); setDoing('Choosing another idea') }
        else if (e.type === 'attempt') { change({ attempts: [...now.attempts, e.attempt], best: e.attempt.best ? e.attempt.n : now.best }); onShow(e.attempt); setDoing('Reading the result') }
        else if (e.type === 'done') { change(e); const b = now.attempts.find((a) => a.n === e.best); if (b) onShow(b) }
        else if (e.type === 'error') setError(e.message)
      }, c.signal)
    } catch (e) { if (!c.signal.aborted) setError((e as Error).message) } finally { stop.current = null; setDoing('') }
  }

  if (on === null) return error ? <p className="error" role="alert">{error}</p> : null
  const mine = run?.key === runKey && (doing || run.attempts.length) ? run : null
  const best = !doing && mine?.attempts.find((a) => a.n === mine.best)
  return (
    <>
      <h2 className="row"><span>AI engineer</span>{on && !doing && <button className="link" onClick={() => toggle(false)}>Turn off</button>}</h2>
      {!on ? <>
        <p className="hint">Off. When on, it reads each new plan, double-checks its exits and stairs, and can suggest designs that the burn then tests. This sends the plan's image, measurements and burn results to Anthropic, the AI provider, which keeps them for 30 days. Use is billed to your AI account.</p>
        <button onClick={() => toggle(true)}>Turn on AI</button>
      </> : <>
        {!mine && <p className="hint">The AI suggests a design, the burn tests it, and the AI tries again, up to 6 times. This sends the plan's image, measurements and burn results to Anthropic, the AI provider.</p>}
        {mine && <ol className="attempts">{mine.attempts.map((a) => (
          <li key={a.n} className={shown?.n === a.n ? 'on' : ''}>
            <button className="link" onClick={() => onShow(a, true)}>{a.n}. {plain(a.idea)}</button>
            <p>{plain(a.why)}</p>
            <p><b className={worst(a.map).lost ? 'bad' : 'good'}>{amount(worst(before).lost)} → {amount(worst(a.map).lost)}</b> not out after 8 minutes, worst room{a.critical.length + a.warnings.length > 0 && <span className="bad"> · {a.critical.length + a.warnings.length} code {a.critical.length + a.warnings.length === 1 ? 'problem' : 'problems'} left</span>}{a.n === mine.best && <span className="good"> · Best so far</span>}</p>
            {shown?.n === a.n && <div className="result"><Compare before={worst(before)} after={a.map.rooms.find((r) => r.room === before.worst)!} /><p>People, when the fire starts in {drawn.model.rooms[before.worst].name}. It is playing on the model now.</p></div>}
          </li>
        ))}</ol>}
        {notes.map((n, i) => <p key={i} className="hint">Could not be built. {n}</p>)}
        {doing && <div className="progress" role="status"><progress /><span>{doing}…</span></div>}
        {!doing && mine?.summary && <blockquote>{plain(mine.summary)}<footer>Written by AI. The figures in the list above come from the burns.{mine.cost > 0 && ` This run cost about $${mine.cost.toFixed(2)}.`}</footer></blockquote>}
        {best && (inUse(best) ? <p className="good">Design {best.n} is in use.</p> : <button className="primary" onClick={() => onUse(best)}>Use design {best.n}</button>)}
        {doing ? stop.current && <button onClick={() => stop.current?.abort()}>Stop</button>
          : <button className={mine ? '' : 'primary'} onClick={start}>{mine ? 'Run the AI engineer again' : 'Let AI redesign it'}</button>}
      </>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}

/** The plan with room numbers and a metre scale, so Claude can match the drawing to the measurements. PNG, base64. */
function picture(plan: HTMLCanvasElement, { model: m }: Design) {
  const k = Math.min(1, 1500 / Math.max(plan.width, plan.height)), pad = 34
  const c = document.createElement('canvas')
  c.width = Math.round(plan.width * k) + pad; c.height = Math.round(plan.height * k) + pad
  const q = c.getContext('2d')!, g = m.grid
  q.fillStyle = '#fff'; q.fillRect(0, 0, c.width, c.height)
  q.drawImage(plan, pad, pad, plan.width * k, plan.height * k)
  const X = (v: number) => pad + (g.px0 + v / g.mPerPx) * k, Y = (v: number) => pad + (g.py0 + v / g.mPerPx) * k
  q.font = '600 13px sans-serif'; q.textAlign = 'center'; q.textBaseline = 'middle'
  const every = Math.max(1, Math.ceil((g.w * g.cell) / 60)) * 5
  q.fillStyle = q.strokeStyle = '#1d4ed8'
  for (let v = 0; v <= g.w * g.cell; v += every) { q.fillText(`${v}`, X(v), 12); q.fillRect(X(v), 22, 1, 8) }
  for (let v = 0; v <= g.h * g.cell; v += every) { q.fillText(`${v}`, 12, Y(v)); q.fillRect(22, Y(v), 8, 1) }
  for (const r of m.rooms) {
    const t = `Room ${r.id + 1}`, w = q.measureText(t).width + 10
    q.fillStyle = '#1d4ed8'; q.fillRect(X(r.x) - w / 2, Y(r.y) + 24, w, 19)
    q.fillStyle = '#fff'; q.fillText(t, X(r.x), Y(r.y) + 34)
  }
  return c.toDataURL('image/png').split(',')[1]
}
