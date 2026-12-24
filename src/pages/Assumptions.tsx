// What the app took for granted about the building: one line, which opens into the form that changes it.
import { useState } from 'react'
import { people as headcount, USES } from '../core/rules'
import { FIRE_FOR, FIRES, type FireSize } from '../core/sim'
import type { Model, Settings, Use } from '../core/types'
import { usePlan } from '../PlanLayout'

const FOOT = 0.3048
const tidy = (v: number) => String(Math.round(v * 100) / 100)

export function Assumptions({ model }: { model: Model }) {
  const { work, redraw } = usePlan()
  const { settings: s, size } = work
  const unit = work.setup.unit ?? 'm', per = unit === 'ft' ? FOOT : 1
  const [use, setUse] = useState(s.use)
  const [floor, setFloor] = useState(s.floor)
  const [fire, setFire] = useState<FireSize>(size)
  const people = headcount(model, s)
  const save = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget), num = (k: string) => Number(f.get(k)) || undefined
    const least = floor === 'upper' ? 2 : 1, height = num('height')
    const next: Settings = {
      ...s, use, floor, storeys: Math.min(200, Math.max(least, Math.round(num('storeys') ?? s.storeys))),
      // An untouched height keeps its exact value, which rounding for feet would change.
      height: height && tidy(s.height / per) !== tidy(height) ? Math.min(8, Math.max(2.3, height * per)) : s.height,
      people: num('people') && Math.min(100000, Math.max(1, Math.round(num('people')!))), riser: num('riser') && Math.min(300, Math.max(100, num('riser')!)),
    }
    redraw({ settings: next, size: fire })
  }
  return (
    <details className="assumed">
      <summary className="group"><span>We assumed <em>{USES[s.use]}, {s.floor === 'ground' ? 'ground floor' : 'upper floor'}, {people.toLocaleString('en')} people</em></span></summary>
      <form className="form" onSubmit={save}>
          <label>Building<select value={use} onChange={(e) => { const u = e.target.value as Use; setUse(u); setFire(FIRE_FOR[u]) }}>{Object.entries(USES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>This drawing shows<select value={floor} onChange={(e) => setFloor(e.target.value as Settings['floor'])}><option value="ground">Ground floor</option><option value="upper">An upper floor</option></select></label>
          <label>Storeys<input name="storeys" type="number" min="1" max="200" defaultValue={s.storeys} /></label>
          <label>People on this floor<input name="people" type="number" min="1" max="100000" defaultValue={s.people ?? ''} placeholder="Set by the code" /></label>
          <label>Ceiling height<span className="unit"><input name="height" type="number" step="any" min="0" defaultValue={tidy(s.height / per)} /> {unit}</span></label>
          <label>Stair step height<span className="unit"><input name="riser" type="number" min="100" max="300" defaultValue={s.riser ?? ''} placeholder="Unknown" /> mm</span></label>
          <label>Fire type<select value={fire} onChange={(e) => setFire(e.target.value as FireSize)}>{Object.entries(FIRES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label>
          <button className="primary">Use these and burn again</button>
      </form>
    </details>
  )
}
