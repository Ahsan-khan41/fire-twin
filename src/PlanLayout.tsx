// Loads one plan by the ID in the address, shares it with the plan's pages, and saves changes as they are made.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Outlet, useOutletContext, useParams } from 'react-router'
import type { PlanDetail, Work } from '../server/schema'
import { api } from './api'
import { applyPatch } from './core/rules'
import type { Model, Patch, Settings } from './core/types'
import { loadPlan, type Drawing } from './load'
import { Header, Notice, shortId } from './parts'
import { drawnModel, firstWork, metresPerPixel, named, wallsFrom } from './work'

export interface Ctx {
  plan: PlanDetail
  drawing: Drawing
  work: Work
  walls: Uint8Array
  /** As drawn, and with the accepted fixes. Null until the scale is set. */
  drawn: Model | null
  design: { model: Model; settings: Settings } | null
  /** Changes that keep the fixes */
  update: (w: Partial<Work>) => void
  /** Changes to the drawing or building, which start again from the design as drawn */
  redraw: (w: Partial<Work>) => void
  /** Finishes saving; rejects if it could not */
  flush: () => Promise<void>
}
export const usePlan = () => useOutletContext<Ctx>()

export function PlanRoute() {
  const { id } = useParams()
  return <Loader key={id} id={id!} />
}

function Loader({ id }: { id: string }) {
  const [got, setGot] = useState<{ plan: PlanDetail; drawing: Drawing; work: Work } | null>(null)
  const [error, setError] = useState<{ status?: number; message: string } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setError(null)
    Promise.all([api.plan(id), api.file(id)]).then(async ([plan, file]) => {
      const drawing = await loadPlan(file, plan.name)
      const work = plan.work ?? firstWork(drawing.raster, null)
      if (!work) throw new Error('No walls were found in this drawing.')
      if (live) setGot({ plan, drawing, work })
    }).catch((e) => { if (live) setError(e) })
    return () => { live = false }
  }, [id, tries])
  if (error) return <div className="app"><Header /><Notice title={error.status === 404 ? 'Plan not found' : 'This plan could not be opened'} text={error.message} retry={error.status === 404 ? undefined : () => setTries(tries + 1)} /></div>
  if (!got) return <div className="app"><Header /><p className="loading">Opening plan…</p></div>
  return <PlanLayout {...got} />
}

function PlanLayout({ plan, drawing, work: first }: { plan: PlanDetail; drawing: Drawing; work: Work }) {
  const [work, setWork] = useState(first)
  const [status, setStatus] = useState<'saved' | 'saving' | 'failed'>('saved')
  const waiting = useRef<Work | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())
  const busy = useRef(false)

  const flush = useCallback(() => {
    // One save at a time, always sending the latest version last
    if (!waiting.current) return chain.current
    const before = busy.current ? chain.current.catch(() => {}) : null
    const run = async () => {
      if (before) await before
      const w = waiting.current
      if (!w) return
      busy.current = true
      waiting.current = null
      try {
        await api.savePlan(plan.id, w)
        if (!waiting.current) setStatus('saved')
      } catch (e) {
        waiting.current ??= w
        setStatus('failed')
        throw e
      } finally { busy.current = false }
    }
    // Starts at once when nothing else is saving, so the next page knows to wait for it
    chain.current = run()
    return chain.current
  }, [plan.id])

  const seen = useRef(first)
  useEffect(() => {
    if (seen.current === work) return
    seen.current = work
    waiting.current = work
    setStatus('saving')
    const t = setTimeout(() => flush().catch(() => {}), 400)
    return () => clearTimeout(t)
  }, [work, flush])
  useEffect(() => () => { flush().catch(() => {}) }, [flush]) // leaving for another plan
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (waiting.current) { flush().catch(() => {}); e.preventDefault() } }
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [flush])

  const { setup, settings, patches } = work
  const walls = useMemo(() => wallsFrom(drawing.raster, setup.thick, setup.edits), [drawing, setup.thick, setup.edits])
  const mPerPx = metresPerPixel(setup)
  // Where the names are divides open spaces; what they say does not.
  const places = setup.names?.map((q) => `${q.x},${q.y},${q.open ?? ''}`).join(' ')
  const read = useMemo(() => drawnModel(drawing.raster, walls, mPerPx, settings.floor, setup.edits, setup.toggles, setup.names), [drawing, walls, mPerPx, settings.floor, setup.edits, setup.toggles, places])
  const drawn = useMemo(() => read && named(read, setup.names), [read, setup.names])
  const design = useMemo(() => drawn && (patches as Patch[]).reduce((d, p) => applyPatch(d.model, d.settings, p), { model: drawn, settings: settings as Settings }), [drawn, settings, patches])

  const update = useCallback((w: Partial<Work>) => setWork((old) => ({ ...old, ...w })), [])
  const redraw = useCallback((w: Partial<Work>) => setWork((old) => ({ ...old, patches: [], fire: null, toFix: null, ...w })), [])
  const ctx: Ctx = { plan, drawing, work, walls, drawn, design, update, redraw, flush }
  const base = `/plans/${plan.id}`
  return (
    <div className="app">
      <Header>
        <span className="file"><b>{plan.name}</b> <span className="id" title={plan.id}>{shortId(plan.id)}</span></span>
        <span className="save" role="status">{status === 'failed' ? <button className="link" onClick={() => { setStatus('saving'); flush().catch(() => {}) }}>Not saved. Try again</button> : status === 'saving' ? 'Saving…' : 'Saved'}</span>
        <nav>
          <NavLink to={`${base}/setup`}>Plan</NavLink>
          {drawn ? <NavLink to={`${base}/design`}>3D and checks</NavLink> : <span title="Set the scale first">3D and checks</span>}
          {drawn ? <NavLink to={`${base}/risk`}>Risk</NavLink> : <span title="Set the scale first">Risk</span>}
          <NavLink to={`${base}/burns`}>Burns</NavLink>
        </nav>
      </Header>
      <Outlet context={ctx} />
    </div>
  )
}
