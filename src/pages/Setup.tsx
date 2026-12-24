import { useState } from 'react'
import { useNavigate } from 'react-router'
import type { Setup } from '../../server/schema'
import { people as headcount, USES } from '../core/rules'
import type { Model, Settings, Use } from '../core/types'
import { PlanEditor, type Tool } from '../PlanEditor'
import { usePlan } from '../PlanLayout'
import { useTitle } from '../parts'

export function SetupPage() {
  const { plan, drawing, work, walls, drawn, redraw } = usePlan()
  useTitle(plan.name)
  const go = useNavigate()
  const { setup, settings } = work
  const [tool, setTool] = useState<Tool>(setup.metres ? 'pick' : 'scale')
  const [metres, setMetres] = useState(String(setup.metres ?? ''))
  const set = (s: Partial<Setup>) => redraw({ setup: { ...setup, ...s } })
  return (
    <main>
      <section className="stage paper">
        <div className="tools">
          {([['pick', 'Exits'], ['scale', 'Scale'], ['erase', 'Erase'], ['wall', 'Wall'], ['stair', 'Stair']] as [Tool, string][]).map(([t, l]) => (
            <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)}>{l}</button>
          ))}
          <button disabled={!setup.edits.length} onClick={() => set({ edits: setup.edits.slice(0, -1) })}>Undo</button>
          <span>{{
            pick: 'Click a label to switch it between exit and window.', scale: 'Drag along any length you know.', erase: 'Drag a box over walls to remove them.',
            wall: 'Drag to draw a missing wall.', stair: 'Drag a box over one flight of stairs.',
          }[tool]}</span>
        </div>
        <div className="sheet">
          <PlanEditor drawing={drawing} walls={walls} model={drawn} tool={tool} scale={setup.scale}
            onEdit={(e) => set({ edits: [...setup.edits, e] })} onScale={(scale) => set({ scale })}
            onToggle={(id) => set({ toggles: { ...setup.toggles, [id]: !drawn!.exits.find((e) => e.id === id)!.open } })} />
        </div>
      </section>
      <aside>
        <h2>Scale</h2>
        <label>Length of the orange line
          <span className="unit"><input autoFocus={!setup.metres} type="number" min="1" step="0.1" value={metres} placeholder="e.g. 24" onFocus={() => setTool('scale')}
            onChange={(e) => { setMetres(e.target.value); const v = Number(e.target.value); set({ metres: v > 0 && v <= 10000 ? v : null }) }} /> m</span>
        </label>
        <p className="hint">{setup.metres ? 'Every width and distance depends on this, so check it against a dimension on the drawing.' : 'Enter the real length to continue. The line starts out across the whole building.'}</p>
        <h2>Building</h2>
        <SettingsForm s={settings} m={drawn} change={(s) => redraw({ settings: { ...settings, ...s } })} />
        <h2>Wall detection</h2>
        <label>Ignore lines thinner than
          <span className="unit"><input type="range" min="1" max="16" value={setup.thick} onChange={(e) => set({ thick: Number(e.target.value) })} /> {setup.thick} px</span>
        </label>
        <div className="grow" />
        {drawn && <p className="found">Found {drawn.rooms.length} {drawn.rooms.length === 1 ? 'space' : 'spaces'}, {drawn.doors.length} inside doors, {drawn.exits.filter((e) => e.open).length} usable exits or stairs and {Math.round(drawn.area).toLocaleString('en')} m² of floor.</p>}
        <button className="primary" disabled={!drawn} onClick={() => go(`/plans/${plan.id}/design`)}>Build 3D model</button>
      </aside>
    </main>
  )
}

function SettingsForm({ s, m, change }: { s: Settings; m: Model | null; change: (s: Partial<Settings>) => void }) {
  const num = (v: string, max: number) => (Number(v) > 0 ? Math.min(max, Number(v)) : undefined)
  const least = s.floor === 'upper' ? 2 : 1
  return (
    <div className="form">
      <label>Use<select value={s.use} onChange={(e) => change({ use: e.target.value as Use, people: undefined })}>{Object.entries(USES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>This drawing shows<select value={s.floor} onChange={(e) => change({ floor: e.target.value as Settings['floor'], storeys: e.target.value === 'upper' ? Math.max(2, s.storeys) : s.storeys })}><option value="ground">Ground floor</option><option value="upper">An upper floor</option></select></label>
      <label>Storeys<input type="number" min={least} max="60" value={s.storeys} onChange={(e) => change({ storeys: Math.min(200, Math.max(least, Math.round(Number(e.target.value)))) })} /></label>
      <label>Ceiling height<span className="unit"><input type="number" min="2.3" max="8" step="0.1" value={s.height} onChange={(e) => { const v = Number(e.target.value); if (v >= 2.3 && v <= 8) change({ height: v }) }} /> m</span></label>
      <label>People on this floor<input type="number" min="1" value={s.people ?? ''} placeholder={m ? `${headcount(m, s)} by code` : ''} onChange={(e) => change({ people: e.target.value ? Math.max(1, Math.round(num(e.target.value, 100000) ?? 1)) : undefined })} /></label>
      <label>Stair step height<span className="unit"><input type="number" min="100" max="300" value={s.riser ?? ''} placeholder="unknown" onChange={(e) => change({ riser: num(e.target.value, 1000) })} /> mm</span></label>
    </div>
  )
}
