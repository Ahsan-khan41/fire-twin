// Loads one plan by the ID in the address, shares it with the plan's pages, and saves changes as they are made.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, Outlet, useMatch, useOutletContext, useParams } from 'react-router'
import type { PlanDetail, Work } from '../server/schema'
import { api } from './api'
import { applyPatch } from './core/rules'
import type { Model, Patch, Settings } from './core/types'
import { loadPlan, type Drawing } from './load'
import { Header, Notice, shortId, Steps, type Step } from './parts'
import { prepare, type Stage } from './prepare'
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
  /** Something that did not work while the drawing was read */
  note?: string
  /** Finishes saving; rejects if it could not */
  flush: () => Promise<void>
}
export const usePlan = () => useOutletContext<Ctx>()

export function PlanRoute() {
  const { id } = useParams()
  return <Loader key={id} id={id!} />
}

function Loader({ id }: { id: string }) {
  const [got, setGot] = useState<{ plan: PlanDetail; drawing: Drawing; work: Work; note?: string } | null>(null)
  const [stage, setStage] = useState<Stage | null>(null)
  const [error, setError] = useState<{ status?: number; message: string } | null>(null)
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setError(null); setStage(null)
    Promise.all([api.plan(id), api.file(id)]).then(async ([plan, file]) => {
      const drawing = await loadPlan(file, plan.name)
      if (plan.work) { if (live) setGot({ plan, drawing, work: plan.work }); return }
      // New: read it now, so the first thing anyone sees is the answer.
      const first = firstWork(drawing.raster, null)
      if (!first) throw new Error('No walls were found in this drawing.')
      if (!live) return
      setStage('read')
      const { work, note } = await prepare(drawing, wallsFrom(drawing.raster, first.setup.thick, []), first, id, (s) => { if (live) setStage(s) })
        .catch((e) => ({ work: first, note: `The writing on the drawing could not be read. ${(e as Error).message}` }))
      if (!live) return
      await api.savePlan(id, work)
      if (live) setGot({ plan, drawing, work, note })
    }).catch((e) => { if (live) setError(e) })
    return () => { live = false }
  }, [id, tries])
  if (error) return <div className="app"><Header /><Notice title={error.status === 404 ? 'Plan not found' : 'This plan could not be opened'} text={error.message} retry={error.status === 404 ? undefined : () => setTries(tries + 1)} /></div>
  if (stage && !got) {
    const steps: Step[] = [{ label: 'Found the walls', state: 'done' }, { label: 'Reading the room names and sizes', state: stage === 'read' ? 'now' : 'done' }]
    if (stage === 'verify') steps.push({ label: 'AI is double-checking the exits and stairs', state: 'now' })
    steps.push({ label: 'Build it in 3D and check the code', state: 'next' }, { label: 'Burn every room', state: 'next' })
    return <div className="app"><Header /><div className="start"><h1>Reading your plan</h1><p>You don’t need to do anything.</p><Steps steps={steps} /></div></div>
  }
  if (!got) return <div className="app"><Header /><p className="loading">Opening plan…</p></div>
  return <PlanLayout {...got} />
}

function PlanLayout({ plan, drawing, work: first, note }: { plan: PlanDetail; drawing: Drawing; work: Work; note?: string }) {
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
  const redraw = useCallback((w: Partial<Work>) => setWork((old) => ({ ...old, patches: [], fire: null, toFix: null, lost: null, ...w })), [])
  const ctx: Ctx = { plan, drawing, work, walls, drawn, design, note, update, redraw, flush }
  const base = `/plans/${plan.id}`, home = !!useMatch('/plans/:id')
  const ways = drawn?.exits.filter((e) => e.open).length ?? 0, noun = settings.floor === 'upper' ? 'stair' : 'exit'
  const facts = drawn && [`${drawn.rooms.length} ${drawn.rooms.length === 1 ? 'room' : 'rooms'}`, `${ways} ${noun}${ways === 1 ? '' : 's'}`, `${size(drawn, setup.unit)} wide`].join(' · ')
  return (
    <div className="app">
      <Header>
        <span className="file"><b>{plan.name}</b> <span className="facts" title={`Plan ${shortId(plan.id)}`}>{facts}</span></span>
        <span className="save" role="status">{status === 'failed' ? <button className="link" onClick={() => { setStatus('saving'); flush().catch(() => {}) }}>Not saved. Try again</button> : status === 'saving' ? 'Saving…' : 'Saved'}</span>
        {home ? <Link className="button" to={`${base}/correct`}>Something wrong? Correct it</Link> : <Link className="button" to={base}>Back to the result</Link>}
      </Header>
      <Outlet context={ctx} />
    </div>
  )
}

/** How wide the building is, from its outside walls */
function size(m: Model, unit?: 'm' | 'ft') {
  const g = m.grid
  let a = g.w, b = 0
  for (let i = 0; i < g.inside.length; i++) if (g.inside[i]) { const x = i % g.w; a = Math.min(a, x); b = Math.max(b, x + 1) }
  const w = Math.max(0, b - a) * g.cell
  return unit === 'ft' ? `${Math.round(w / 0.3048)} ft` : `${Math.round(w)} m`
}
