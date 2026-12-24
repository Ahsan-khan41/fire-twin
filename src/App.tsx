import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { Header, Notice } from './parts'
import { BurnPage } from './pages/Burn'
import { BurnsPage } from './pages/Burns'
import { DesignPage } from './pages/Design'
import { PlansPage } from './pages/Plans'
import { RiskPage } from './pages/Risk'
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
          <Route index element={<Navigate to="design" replace />} />
          <Route path="setup" element={<SetupPage />} />
          <Route path="design" element={<DesignPage />} />
          <Route path="risk" element={<RiskPage />} />
          <Route path="burns" element={<BurnsPage />} />
          <Route path="burns/:burnId" element={<BurnPage />} />
        </Route>
        <Route path="*" element={<div className="app"><Header /><Notice title="Page not found" /></div>} />
      </Routes>
    </BrowserRouter>
  )
}
