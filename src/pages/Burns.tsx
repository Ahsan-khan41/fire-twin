import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { BurnSummary } from '../../server/schema'
import { api } from '../api'
import { usePlan } from '../PlanLayout'
import { BURN_NOTE, BurnTable, Notice, useTitle } from '../parts'

export function BurnsPage() {
  const { plan } = usePlan()
  useTitle(`Burns, ${plan.name}`)
  const [burns, setBurns] = useState<BurnSummary[] | null>(null)
  const [error, setError] = useState('')
  const load = () => { setError(''); api.burns(plan.id).then(setBurns, (e) => setError(e.message)) }
  useEffect(load, [plan.id])
  if (error) return <Notice title="Burns could not be loaded" text={error} retry={load} />
  return (
    <div className="page">
      <div className="row"><h1>Burns</h1><Link className="button primary" to={`/plans/${plan.id}/design`}>{burns?.length ? 'Burn it again' : 'Set up a burn'}</Link></div>
      {!burns ? <p className="loading">Loading…</p> : burns.length ? <><div className="card"><BurnTable burns={burns} dates /></div><p className="hint">{BURN_NOTE}</p></>
        : <div className="empty"><p>This plan has not been burned yet.</p></div>}
    </div>
  )
}
