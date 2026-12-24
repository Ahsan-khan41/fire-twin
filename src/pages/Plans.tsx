import { useEffect, useState } from 'react'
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
  const load = () => { setError(''); api.plans().then(setPlans, (e) => setError(e.message)) }
  useEffect(load, [])
  if (error) return <div className="app"><Header /><Notice title="Plans could not be loaded" text={error} retry={load} /></div>
  return (
    <div className="app">
      <Header />
      <div className="page">
        <div className="row"><h1>Plans</h1><Link className="button primary" to="/plans/new">Add a plan</Link></div>
        {!plans ? <p className="loading">Loading…</p> : !plans.length ? (
          <div className="empty"><p>No plans yet. Add a floor plan to see it in 3D, check it and burn it.</p></div>
        ) : (
          <div className="card"><table>
            <thead><tr><th>ID</th><th>Plan</th><th>Use</th><th>Checks</th><th>Burns</th><th>Last changed</th></tr></thead>
            <tbody>{plans.map((p) => {
              const to = `/plans/${p.id}/${p.toFix === null ? 'setup' : 'design'}`
              return (
                <tr key={p.id} onClick={() => go(to)}>
                  <td className="id"><Link to={to} title={p.id} onClick={(e) => e.stopPropagation()}>{shortId(p.id)}</Link></td>
                  <td className="name"><b>{p.name}</b></td>
                  <td>{p.use ? USES[p.use] : ''}</td>
                  <td><span className={`status ${p.toFix ? 'bad' : p.toFix === 0 ? 'good' : 'none'}`}>{p.toFix === null ? 'Not checked' : p.toFix ? `${p.toFix} to fix` : 'Nothing to fix'}</span></td>
                  <td>{p.burns ? <Link to={`/plans/${p.id}/burns`} onClick={(e) => e.stopPropagation()}>{p.burns}</Link> : 0}</td>
                  <td>{when(p.updatedAt)}</td>
                </tr>
              )
            })}</tbody>
          </table></div>
        )}
      </div>
    </div>
  )
}
