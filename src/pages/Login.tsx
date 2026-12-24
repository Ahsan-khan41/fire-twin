import { useState, type FormEvent } from 'react'
import { api } from '../api'
import { useTitle } from '../parts'

/** Shown only when the app is online. On your own computer there is no sign-in. */
export function LoginPage({ done }: { done: () => void }) {
  useTitle('Sign in')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const enter = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    try { await api.login(password); done() } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  return (
    <div className="app">
      <header><span className="brand"><img src="/favicon.svg" alt="" />FireTwin</span></header>
      <form className="login" onSubmit={enter}>
        <h1>Sign in</h1>
        <label htmlFor="password">Password</label>
        <input id="password" type="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  )
}
