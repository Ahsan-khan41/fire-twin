import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { Header, Notice } from './parts'
import { BurnPage } from './pages/Burn'
import { PlansPage } from './pages/Plans'
import { ResultPage } from './pages/Result'
import { SetupPage } from './pages/Setup'
import { UploadPage } from './pages/Upload'
import { PlanRoute } from './PlanLayout'

export default function App() {
  return (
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
  )
}
