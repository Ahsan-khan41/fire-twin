import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api'
import { loadPlan } from '../load'
import { Header, useTitle } from '../parts'
import { firstWork } from '../work'

export function UploadPage() {
  useTitle('Add a plan')
  const go = useNavigate()
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const open = async (file: Blob, name: string, metres: number | null = null) => {
    if (busy) return
    setError(''); setBusy(true)
    try {
      // Read it before saving, so a file that cannot be used never becomes a plan.
      const d = await loadPlan(file, name).catch(() => { throw new Error('That file could not be read. Use a PNG, JPG, SVG or PDF floor plan.') })
      const work = firstWork(d.raster, metres)
      if (!work) throw new Error('No walls found. Try a clearer or larger image of the floor plan.')
      const plan = await api.addPlan(file, name)
      await api.savePlan(plan.id, work)
      go(`/plans/${plan.id}/setup`)
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <div className="app">
      <Header />
      <div className="start">
        <h1>Add a plan</h1>
        <p>Upload a floor plan. See it in 3D, find the fire safety problems, burn it, fix it, and burn it again.</p>
        <label className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) open(f, f.name) }}>
          <input type="file" accept="image/*,.pdf" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) open(f, f.name) }} />
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
          <b>{busy ? 'Reading the plan…' : 'Choose a floor plan'}</b>
          <span>or drop it here. PDF, PNG, JPG or SVG, one floor.</span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row"><button className="link" disabled={busy} onClick={async () => open(await (await fetch('/sample-plan.svg')).blob(), 'Sample office floor', 34)}>Try the sample office floor</button>
        <span>Your plan stays on this computer.</span></div>
      </div>
    </div>
  )
}
