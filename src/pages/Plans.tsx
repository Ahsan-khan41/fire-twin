import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { PlanSummary } from '../../server/schema'
import { api } from '../api'
import { USES } from '../core/rules'
import { Header, Notice, shortId, useTitle, when } from '../parts'

export function PlansPage() {
  useTitle('Plans')
  const go = useNavigate()
  const [plans, setPlans] = useState<PlanSummary[] | null>(null)
  const [error, setError] = useState('')
  const [doomed, setDoomed] = useState<PlanSummary | null>(null)
  const load = () => { setError(''); api.plans().then(setPlans, (e) => setError(e.message)) }
  useEffect(load, [])
  if (error) return <div className="app"><Header /><Notice title="Plans could not be loaded" text={error} retry={load} /></div>
  return (
    <div className="app">
      <Header />
      <div className="page">
        <div className="row"><h1>Plans</h1><Link className="button primary" to="/plans/new">Add a plan</Link></div>
        {!plans ? <p className="loading">Loading…</p> : !plans.length ? (
          <div className="empty"><p>No plans yet. Add a floor plan to find out who gets out in a fire, and what to fix.</p></div>
        ) : (
          <div className="card"><table>
            <thead><tr><th>ID</th><th>Plan</th><th>Use</th><th>Result</th><th>Burns</th><th>Last changed</th><th><span className="sr">Delete</span></th></tr></thead>
            <tbody>{plans.map((p) => {
              const to = `/plans/${p.id}`
              return (
                <tr key={p.id} onClick={() => go(to)}>
                  <td className="id"><Link to={to} title={p.id} onClick={(e) => e.stopPropagation()}>{shortId(p.id)}</Link></td>
                  <td className="name"><b>{p.name}</b></td>
                  <td>{p.use ? USES[p.use] : ''}</td>
                  <td><Status plan={p} /></td>
                  <td>{p.burns}</td>
                  <td>{when(p.updatedAt)}</td>
                  <td className="act"><button className="icon" aria-label={`Delete ${p.name}`} title="Delete" onClick={(e) => { e.stopPropagation(); setDoomed(p) }}><Bin /></button></td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
      </div>
      {doomed && <Confirm plan={doomed} close={() => setDoomed(null)} gone={() => { setPlans((q) => q!.filter((x) => x.id !== doomed.id)); setDoomed(null) }} />}
    </div>
  )
}

/** People come first, then the code. Nothing is called fine before it has been burned. */
function Status({ plan: { lost, toFix } }: { plan: PlanSummary }) {
  const [c, t] = lost ? ['bad', `${Math.max(1, Math.round(lost)).toLocaleString('en')} not out in time`] : lost === null ? ['none', 'Not burned yet'] : toFix ? ['warn', `${toFix} to fix`] : ['good', 'Nothing to fix']
  return <span className={`status ${c}`}>{t}</span>
}

const Bin = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 7h16M9.500 7V4.500h5V7M6.500 7l.8 12.500h9.400l.8-12.500M10 11v5M14 11v5" /></svg>

function Confirm({ plan, close, gone }: { plan: PlanSummary; close: () => void; gone: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { ref.current!.showModal() }, [])
  const remove = async () => {
    setBusy(true); setError('')
    // Already deleted in another tab counts as done.
    try { await api.deletePlan(plan.id); gone() } catch (e) { if ((e as { status?: number }).status === 404) gone(); else { setError((e as Error).message); setBusy(false) } }
  }
  return (
    <dialog ref={ref} aria-labelledby="del" onClose={close} onCancel={(e) => { if (busy) e.preventDefault() }}>
      <h2 id="del">Delete “{plan.name}”?</h2>
      <p>This deletes {plan.burns ? `the drawing, your changes and ${plan.burns === 1 ? 'its burn' : `its ${plan.burns} burns`}` : 'the drawing and your changes'}. It cannot be undone.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div><button autoFocus disabled={busy} onClick={() => ref.current!.close()}>Cancel</button><button className="danger" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Delete plan'}</button></div>
    </dialog>
  )
}
