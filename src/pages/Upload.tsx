import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api'
import { loadPlan } from '../load'
import { Header, useTitle } from '../parts'
import { firstWork } from '../work'

/** A file name without its ending */
const title = (name: string) => name.replace(/\.[a-z0-9]{2,4}$/i, '') || name

const SAMPLES = [
  ['mall-ground-floor', 'Shopping mall', 'Ground floor'], ['mall-typical-floor', 'Shopping mall', 'Upper floor'],
  ['office-ground-floor', 'Office', 'Ground floor'], ['office-typical-floor', 'Office', 'Upper floor'],
  ['apartments-ground-floor', 'Apartments', 'Ground floor'], ['apartments-typical-floor', 'Apartments', 'Upper floor'],
  ['school-ground-floor', 'School', 'Ground floor'], ['school-first-floor', 'School', 'First floor'],
  ['factory-ground-floor', 'Factory', 'Ground floor'], ['factory-first-and-second-floor', 'Factory', 'First and second floor'], ['factory-third-floor', 'Factory', 'Third floor'],
]

export function UploadPage() {
  useTitle('Add a plan')
  const go = useNavigate()
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState('')
  const [ai, setAi] = useState<{ on: boolean; local: boolean } | null>(null)
  useEffect(() => { api.ai().then(setAi, () => {}) }, [])
  const turn = (on: boolean) => { api.setAi(on).then((r) => setAi((q) => q && { ...q, on: r.on }), (e) => setError(e.message)) }
  const [error, setError] = useState('')

  const open = async (file: Blob, name: string) => {
    if (busy) return
    setError(''); setBusy(name)
    try {
      // Read it before saving, so a file that cannot be used never becomes a plan.
      const d = await loadPlan(file, (file as File).name ?? name).catch(() => { throw new Error('That file could not be read. Use a PNG, JPG, SVG or PDF floor plan.') })
      if (!firstWork(d.raster, null)) throw new Error('No walls found. Try a clearer or larger image of the floor plan.')
      go(`/plans/${(await api.addPlan(file, name)).id}`)
    } catch (e) { setError((e as Error).message); setBusy('') }
  }
  const sample = async (file: string, name: string) => { try { await open(await (await fetch(`/samples/${file}.svg`)).blob(), name) } catch (e) { setError((e as Error).message) } }
  return (
    <div className="app">
      <Header />
      <div className="start">
        <h1>Add a plan</h1>
        <p>Drop in a floor plan. FireTwin builds it in 3D, burns every room, and tells you who gets out and what to fix.</p>
        <label className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) open(f, title(f.name)) }}>
          <input type="file" accept="image/*,.pdf" disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) open(f, title(f.name)) }} />
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></svg>
          <b>{busy ? 'Opening the drawing…' : 'Choose a floor plan'}</b>
          <span>{busy ? 'Nothing else to do. It works by itself from here.' : 'or drop it here. PDF, PNG, JPG or SVG, one floor.'}</span>
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <section className="samples" aria-labelledby="samples">
          <h2 id="samples">No plan at hand? Try one of ours</h2>
          <ul>{SAMPLES.map(([f, use, floor]) => {
            const name = `Sample ${use.toLowerCase()}, ${floor.toLowerCase()}`
            return <li key={f}><button disabled={!!busy} className={busy === name ? 'on' : ''} onClick={() => sample(f, name)}><img src={`/samples/${f}.svg`} alt="" /><b>{use}</b><span>{busy === name ? 'Opening…' : floor}</span></button></li>
          })}</ul>
        </section>
        {ai && <p className="hint">{ai.local ? 'Your plans are kept on this computer.' : 'Your plans are kept in your online database.'} {ai.on ? 'AI is on: it reads each new plan and double-checks the exits, so a picture of the plan is sent to Anthropic, the AI provider.' : 'AI is off. Turned on, it reads each new plan and double-checks the exits. A picture of the plan is then sent to Anthropic, the AI provider, and use is billed to your AI account.'} <button className="link" onClick={() => turn(!ai.on)}>{ai.on ? 'Turn AI off' : 'Turn AI on'}</button></p>}
      </div>
    </div>
  )
}
