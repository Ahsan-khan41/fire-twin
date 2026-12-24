import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router'
import { api } from '../api'
import { check, fixAll, people as headcount } from '../core/rules'
import { FIRES, type FireSize } from '../core/sim'
import type { Finding, Model, Patch, Settings } from '../core/types'
import { usePlan, type Ctx } from '../PlanLayout'
import { Pool } from '../pool'
import { useTitle } from '../parts'
import { Viewer } from '../Viewer'
import { Symbol, SYMBOLS, type SymbolType } from '../icons'

export function DesignPage() {
  const ctx = usePlan()
  if (!ctx.design) return <Navigate to={`/plans/${ctx.plan.id}/setup`} replace />
  return <Design {...ctx} model={ctx.design.model} settings={ctx.design.settings} />
}

function Design({ plan, drawing, walls, work, update, flush, model, settings }: Ctx & { model: Model; settings: Settings }) {
  useTitle(plan.name)
  const go = useNavigate()
  const host = useRef<HTMLDivElement>(null)
  const viewer = useRef<Viewer | null>(null)
  const pool = useRef<Pool | null>(null)
  const live = useRef(true)
  const [picked, setPicked] = useState<Finding | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const findings = useMemo(() => check(model, settings), [model, settings])
  const open = findings.filter((f) => f.level === 'critical' || f.level === 'fix')
  const { patches, size } = work
  const fire = useMemo(() => work.fire ?? (({ x, y }) => ({ x, y }))([...model.rooms].sort((a, b) => b.area - a.area)[0]), [work.fire, model])

  // Kept with the plan so the list of plans can show it
  useEffect(() => { if (work.toFix !== open.length) update({ toFix: open.length }) }, [work.toFix, open.length, update])

  useEffect(() => {
    live.current = true
    viewer.current = new Viewer(host.current!)
    return () => { live.current = false; viewer.current?.dispose(); pool.current?.close() }
  }, [])
  useEffect(() => {
    viewer.current!.setScene({ model, settings, walls, imgW: drawing.raster.w, imgH: drawing.raster.h, cutaway: true, badges: true })
  }, [model, settings, walls, drawing])
  useEffect(() => {
    const v = viewer.current!
    v.setFire(fire)
    v.onFloor = (x, y) => {
      const g = model.grid
      if (!busy && g.inside[Math.floor(y / g.cell) * g.w + Math.floor(x / g.cell)]) update({ fire: { x, y } })
    }
  }, [fire, model, busy, update])
  const [shown, setShown] = useState<SymbolType | null>(null)
  useEffect(() => { viewer.current!.setMarker(shown ? onPlan(model, shown) : picked?.at ?? null) }, [picked, shown, model])

  const startBurn = async () => {
    setBusy(true); setFailed(''); setPicked(null)
    const people = headcount(model, settings)
    pool.current ??= new Pool(1)
    try {
      const { result, runs } = await pool.current.burn({ model, settings, people, fire, size })
        .catch(() => { throw new Error('The burn could not be calculated. Try another spot, or check the walls on the plan.') })
      const label = patches.length ? `${open.length ? 'Partly fixed' : 'Fixed'} design` : 'As drawn'
      await flush()
      const b = await api.addBurn(plan.id, { label, settings, size, fire, people, runs }, { result, model, settings, walls })
        .catch((e) => { throw new Error(`The burn could not be saved. ${e.message}`) })
      if (live.current) go(`/plans/${plan.id}/burns/${b.id}`)
    } catch (e) { if (live.current) { setBusy(false); setFailed((e as Error).message) } }
  }
  const add = (p: Patch[]) => { setPicked(null); update({ patches: [...patches, ...p] as typeof patches }) }

  const verify = findings.filter((f) => f.level === 'unknown'), passed = findings.filter((f) => f.level === 'ok')
  const list = (items: Finding[]) => (
    <ul className="findings">
      {items.map((f) => (
        <li key={f.id} className={`${f.level} ${picked?.id === f.id ? 'on' : ''}`} onClick={() => { setShown(null); setPicked(f) }}>
          <i aria-hidden />
          <div>
            <b>{f.level === 'critical' && <span className="level">Critical</span>} {f.title}</b>
            <p>{f.detail}</p>
            <footer><span>{f.clause.startsWith('Table') ? f.clause : `Clause ${f.clause}`}</span>
              {f.fix && <button disabled={busy} onClick={(e) => { e.stopPropagation(); add([f.fix!.patch]) }}>{f.fix.label}</button>}</footer>
          </div>
        </li>
      ))}
    </ul>
  )

  return (
    <main>
      <section className="stage">
        <div ref={host} className="view" />
        <Key model={model} shown={shown} onShow={(t) => { setPicked(null); setShown(t === shown ? null : t) }} />
        <div className="dock">
          <span className="tip">Click the floor to choose where the fire starts.</span>
          <select aria-label="Fire type" value={size} disabled={busy} onChange={(e) => update({ size: e.target.value as FireSize })}>{Object.entries(FIRES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
          <button className="burn" disabled={busy} onClick={startBurn}>{busy ? 'Calculating…' : 'Burn it'}</button>
        </div>
        {failed && <p className="toast" role="alert">{failed}</p>}
      </section>
      <aside>
        <div className="row"><h2>{open.length ? `${open.length} to fix` : 'Nothing left to fix'}</h2>
          {patches.length > 0 && <button className="link" disabled={busy} onClick={() => { setPicked(null); update({ patches: [] }) }}>Undo all fixes</button>}</div>
        {open.some((f) => f.fix) && <button className="primary" disabled={busy} onClick={() => add(fixAll(model, settings).patches)}>Apply all suggested fixes</button>}
        {open.length > 0 && list(open)}
        {verify.length > 0 && <><h3 className="group">Check yourself <span>{verify.length}</span></h3>{list(verify)}</>}
        {passed.length > 0 && <details><summary className="group">{passed.length} passed</summary>{list(passed)}</details>}
        <p className="hint">Checked against the Building Code of Pakistan, Fire Safety Provisions 2016, for new buildings. Covers the items above only. A licensed fire engineer must confirm the design.</p>
      </aside>
    </main>
  )
}

const onPlan = (m: Model, t: SymbolType): { x: number; y: number }[] =>
  t === 'exit' || t === 'newExit' ? m.exits.filter((e) => e.open && !!e.added === (t === 'newExit')) : m.equipment.filter((e) => e.type === t)

/** What is on the plan now, with the symbol used for it on the model */
function Key({ model, shown, onShow }: { model: Model; shown: SymbolType | null; onShow: (t: SymbolType) => void }) {
  const rows = (Object.keys(SYMBOLS) as SymbolType[]).map((t) => ({ t, n: onPlan(model, t).length })).filter((r) => r.n)
  if (!rows.length) return null
  return (
    <div className="key">
      <b>On this design</b>
      {rows.map(({ t, n }) => <button key={t} aria-pressed={shown === t} className={shown === t ? 'on' : ''} title="Point these out on the model" onClick={() => onShow(t)}><Symbol type={t} /><span>{SYMBOLS[t].name[n === 1 ? 0 : 1]}</span><em>{n}</em></button>)}
    </div>
  )
}
