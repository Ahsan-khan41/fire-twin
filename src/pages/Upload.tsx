import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api'
import { loadPlan } from '../load'
import { Header, useTitle } from '../parts'
import { readDrawing } from '../read'
import { applyReading, firstWork, wallsFrom } from '../work'

/** A file name without its ending */
const title = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, '') || name

export function UploadPage() {
  useTitle('Add a plan')
  const go = useNavigate()
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const open = async (file: Blob, name: string, metres: number | null = null) => {
    if (busy) return
    setError(''); setBusy('Finding the walls…')
    try {
      // Read it before saving, so a file that cannot be used never becomes a plan.
      const d = await loadPlan(file, (file as File).name ?? name).catch(() => { throw new Error('That file could not be read. Use a PNG, JPG, SVG or PDF floor plan.') })
      const work = firstWork(d.raster, metres)
      if (!work) throw new Error('No walls found. Try a clearer or larger image of the floor plan.')
      const plan = await api.addPlan(file, name)
      setBusy('Reading the room names…')
      const walls = wallsFrom(d.raster, work.setup.thick, [])
      // A plan without readable names still opens; they can be typed in.
      const read = await readDrawing(d, walls, plan.id).catch(() => null)
      const full = read ? applyReading(work, d.raster, walls, read) : work
      if (metres) full.setup.metres = metres
      await api.savePlan(plan.id, full)
      go(`/plans/${plan.id}/setup`)
    } catch (e) { setError((e as Error).message); setBusy('') }
  }
  return (
    <div className="app">
      <Header />
      <div className="start">
        <h1>Add a plan</h1>
        <p>Upload a floor plan. See it in 3D, find the fire safety problems, burn it, fix it, and burn it again.</p>
        <label className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) open(f, title(f.name)) }}>
          <input type="file" accept="image/*,.pdf" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) open(f, title(f.name)) }} />
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
          <b>{busy || 'Choose a floor plan'}</b>
          <span>{busy ? 'This takes a few seconds.' : 'or drop it here. PDF, PNG, JPG or SVG, one floor.'}</span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row"><button className="link" disabled={!!busy} onClick={async () => open(await (await fetch('/sample-plan.svg')).blob(), 'Sample office floor', 34)}>Try the sample office floor</button>
        <span>Your plan stays on this computer unless AI is turned on.</span></div>
      </div>
    </div>
  )
}
