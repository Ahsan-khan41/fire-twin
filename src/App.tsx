import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { api, SIGNED_OUT } from './api'
import { Header, Notice, SignOut } from './parts'
import { BurnPage } from './pages/Burn'
import { LoginPage } from './pages/Login'
import { PlansPage } from './pages/Plans'
import { ResultPage } from './pages/Result'
import { SetupPage } from './pages/Setup'
import { UploadPage } from './pages/Upload'
import { PlanRoute } from './PlanLayout'

export default function App() {
  const [session, setSession] = useState<{ needed: boolean; in: boolean } | null>(null)
  useEffect(() => {
    const out = () => setSession({ needed: true, in: false })
    addEventListener(SIGNED_OUT, out)
    // If the server is down, the pages open and say so themselves.
    api.session().then(setSession, () => setSession({ needed: false, in: true }))
    return () => removeEventListener(SIGNED_OUT, out)
  }, [])
  if (!session) return null
  if (!session.in) return <LoginPage done={() => setSession({ needed: true, in: true })} />
  return (
    <SignOut.Provider value={session.needed}>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/plans" replace />} />
        <Route path="/plans" element={<PlansPage />} />
        <Route path="/plans/new" element={<UploadPage />} />
        <Route path="/plans/:id" element={<PlanRoute />}>
          <Route index element={<ResultPage />} />
          <Route path="correct" element={<SetupPage />} />
          <Route path="burns/:burnId" element={<BurnPage />} />
          {/* Links from before everything was on one page */}
          <Route path="setup" element={<Navigate to="../correct" replace />} />
          {['design', 'risk', 'burns'].map((p) => <Route key={p} path={p} element={<Navigate to=".." replace />} />)}
        </Route>
        <Route path="*" element={<div className="app"><Header /><Notice title="Page not found" /></div>} />
      </Routes>
    </BrowserRouter>
    </SignOut.Provider>
  )
}
