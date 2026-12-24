import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from './api'
import type { BurnSummary } from '../server/schema'
import type { Outcome } from './core/risk'
import { MAX_PEOPLE, type Summary } from './core/sim'

export const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
export const shortId = (id: string) => id.slice(0, 8).toUpperCase()
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

export function useTitle(t: string) { useEffect(() => { document.title = `${t} · FireTwin` }, [t]) }

/** True when the app is online and has a sign-in */
export const SignOut = createContext(false)

export function Header({ children }: { children?: ReactNode }) {
  const online = useContext(SignOut)
  return <header><Link to="/plans" className="brand"><img src="/favicon.svg" alt="" />FireTwin</Link>{children}{online && !children && <button className="signout" onClick={() => void api.logout().catch((e) => alert(e.message))}>Sign out</button>}</header>
}

/** A full page saying why there is nothing to show */
export function Notice({ title, text, retry }: { title: string; text?: string; retry?: () => void }) {
  return (
    <div className="notice">
      <h1>{title}</h1>
      {text && <p>{text}</p>}
      <div>{retry && <button onClick={retry}>Try again</button>} <Link className="button" to="/plans">All plans</Link></div>
    </div>
  )
}

export function range(runs: Summary[], get: (s: Summary) => number, show: (v: number) => string = String) {
  const v = runs.map(get), a = show(Math.min(...v)), b = show(Math.max(...v))
  return a === b ? a : `${a}–${b}`
}

export function BurnTable({ burns, current }: { burns: BurnSummary[]; current?: string }) {
  const go = useNavigate()
  return (
    <table>
      <thead><tr><th>Design</th><th>Out</th><th>Collapsed</th><th>Still inside</th><th>All out</th></tr></thead>
      <tbody>{burns.map((b) => {
        const to = `/plans/${b.planId}/burns/${b.id}`
        return (
          <tr key={b.id} className={current === b.id ? 'on' : ''} onClick={() => go(to)}>
            <td title={when(b.createdAt)}><Link to={to} onClick={(e) => e.stopPropagation()}>{b.n}. {b.label}</Link></td>
            <td>{range(b.runs, (r) => r.out)} of {b.runs[0].people}</td>
            <td className={b.runs.some((r) => r.overcome) ? 'bad' : 'good'}>{range(b.runs, (r) => r.overcome)}</td>
            <td className={b.runs.some((r) => r.inside) ? 'bad' : 'good'}>{range(b.runs, (r) => r.inside)}</td>
            <td>{b.runs.every((r) => r.clear !== null) ? range(b.runs, (r) => r.clear!, clock) : 'No'}</td>
          </tr>
        )
      })}</tbody>
    </table>
  )
}
/** A burn follows a limited crowd, so a bigger one must never look as if everyone in it got out. */
export const CrowdNote = ({ people }: { people: number }) => people > MAX_PEOPLE
  ? <p className="error">Only {MAX_PEOPLE.toLocaleString('en')} of the {people.toLocaleString('en')} people on this floor were simulated. Real queues at the exits would be longer, so do not read this as everyone getting out.</p> : null
export const BURN_NOTE = 'Each fire is burned 5 times with people in different places. The table shows the lowest and highest result, and the replay shows the worst one. This compares designs. It does not predict a real fire.'

/** Collapsed and still inside are very different, so they are never added up without saying so. */
export const Split = ({ lost, down = 0 }: { lost: number; down?: number }) => <>{!!down && <><b>{down.toLocaleString('en')}</b> collapsed in the smoke</>}{!!down && lost > down && ' and '}{lost > down && <><b>{(lost - down).toLocaleString('en')}</b> {lost - down === 1 ? 'was' : 'were'} still inside, trying to get out</>}</>

/** The same fire in two designs, with collapsed and still inside kept apart */
export const Compare = ({ before, after }: { before: Outcome; after: Outcome }) => (
  <table>
    <thead><tr><th><span className="sr">People</span></th><th>Before</th><th>After</th></tr></thead>
    <tbody>{([['Collapsed in smoke', (o) => o.down ?? 0], ['Still inside after 8 min', (o) => o.lost - (o.down ?? 0)]] as [string, (o: Outcome) => number][]).map(([l, get]) =>
      <tr key={l}><th>{l}</th>{[before, after].map((o, i) => <td key={i} className={get(o) ? 'bad' : 'good'}>{get(o).toLocaleString('en')}</td>)}</tr>)}</tbody>
  </table>
)

export interface Step { label: string; state: 'done' | 'now' | 'next'; detail?: string }
/** What the app has done by itself so far, and what is left */
export const Steps = ({ steps }: { steps: Step[] }) => (
  <ol className="steps" role="status">{steps.map((s) => <li key={s.label} className={s.state}><i aria-hidden /><span>{s.label}{s.detail && <small>{s.detail}</small>}</span></li>)}</ol>
)
