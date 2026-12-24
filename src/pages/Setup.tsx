import { useCallback, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import type { Setup, Work } from '../../server/schema'
import { guessWalls, HOLLOW } from '../core/plan'
import { prepare } from '../prepare'
import { roomAt, wallsFrom } from '../work'
import type { Room } from '../core/types'
import { PlanEditor, type Tool } from '../PlanEditor'
import { usePlan } from '../PlanLayout'
import { useTitle } from '../parts'

const FOOT = 0.3048
/** A room's own name, or nothing while it only has a number */
const shown = (r: Room) => (r.name === `Room ${r.id + 1}` ? '' : r.name)
const tidy = (v: number) => String(Math.round(v * 100) / 100)

export function SetupPage() {
  const { plan, drawing, work, walls, drawn, update, redraw } = usePlan()
  useTitle(`Correct ${plan.name}`)
  const go = useNavigate()
  const { setup, settings } = work
  const [tool, setTool] = useState<Tool>('pick')
  const [reading, setReading] = useState(false)
  const [note, setNote] = useState('')
  const unit = setup.unit ?? 'm', per = unit === 'ft' ? FOOT : 1
  const [typed, setTyped] = useState(setup.metres ? tidy(setup.metres / per) : '')
  const best = useMemo(() => guessWalls(drawing.raster), [drawing])
  const length = useCallback((m: number) => (unit === 'ft' ? `${(m / FOOT).toFixed(1)} ft` : `${m.toFixed(2)} m`), [unit])
  // Doors three times too wide mean feet were typed as metres.
  const inside = drawn?.doors ?? [], widths = (inside.length > 2 ? inside : [...inside, ...(drawn?.exits.filter((e) => e.kind === 'door') ?? [])]).map((d) => d.width).sort((a, b) => a - b)
  const door = widths[Math.floor(widths.length / 2)] ?? 0
  const looksFeet = unit === 'm' && door > 1.9 && door * FOOT > 0.5
  const set = (s: Partial<Setup>) => redraw({ setup: { ...setup, checked: undefined, ...s } }) // Claude's check was of the old drawing
  const toMetres = (text: string, k: number) => { const v = Number(text) * k; return v > 0 && v <= 10000 ? v : null }
  /** A name belongs to a spot on the drawing, so it stays with its room when the walls change. It does not affect the fixes. */
  const rename = (r: Room, text: string) => {
    if (text === shown(r)) return
    const g = drawn!.grid, all = setup.names ?? [], i = all.findIndex((q) => roomAt(drawn!, (q.x - g.px0) * g.mPerPx, (q.y - g.py0) * g.mPerPx) === r.id)
    // Taking a name away can join two spaces again, which changes the building.
    if (!text) set({ names: all.filter((_, k) => k !== i) })
    else update({ setup: { ...setup, names: i < 0 ? [...all, { x: r.x / g.mPerPx + g.px0, y: r.y / g.mPerPx + g.py0, text }] : all.map((q, k) => (k === i ? { ...q, text } : q)) } })
  }
  /** Reads the names and sizes on the drawing, replacing the names there are now */
  const read = async () => {
    setReading(true); setNote('')
    try {
      const old = best === HOLLOW && setup.thick !== best, base: Work = old ? { ...work, setup: { ...setup, thick: best, edits: [], toggles: {} } } : work
      const w = old ? wallsFrom(drawing.raster, best, []) : walls
      const r = await prepare(drawing, w, base, plan.id)
      if (!r.named) setNote(r.note ?? 'No room names could be read. Type them below.')
      else {
        redraw(r.work)
        setTyped(r.work.setup.metres ? tidy(r.work.setup.metres / (r.work.setup.unit === 'ft' ? FOOT : 1)) : '')
        setNote(r.note ?? '')
      }
    } catch (e) { setNote(`The drawing could not be read. ${(e as Error).message}`) } finally { setReading(false) }
  }
  /** Keeps the number that was typed and changes what it means */
  const setUnit = (u: 'm' | 'ft') => redraw({
    setup: { ...setup, unit: u, metres: toMetres(typed, u === 'ft' ? FOOT : 1) },
    // A ceiling over 6 m on such a plan was typed in feet too.
    settings: u === 'ft' && settings.height > 6 ? { ...settings, height: Math.max(2.3, settings.height * FOOT) } : settings,
  })
  return (
    <main>
      <section className="stage paper">
        <div className="tools">
          {([['pick', 'Exits'], ['scale', 'Scale'], ['erase', 'Erase'], ['wall', 'Wall'], ['stair', 'Stair'], ['space', 'Outdoors'], ['name', 'Room name']] as [Tool, string][]).map(([t, l]) => (
            <button key={t} className={tool === t ? 'on' : ''} onClick={() => setTool(t)}>{l}</button>
          ))}
          <button disabled={!setup.edits.length} onClick={() => set({ edits: setup.edits.slice(0, -1) })}>Undo</button>
          <span>{{
            pick: 'Click a label to switch it between exit and not an exit.', scale: 'Drag along any length you know.', erase: 'Drag a box over walls to remove them.',
            wall: 'Drag to draw a missing wall.', stair: 'Drag a box over one flight of stairs.', space: 'Click a porch, lawn or open shaft to leave it out. Click again to bring it back.', name: 'Click a space to name it. Two names in one open space divide it.',
          }[tool]}</span>
        </div>
        {setup.read && setup.thick !== best && best === HOLLOW && <div className="ask"><span>The walls on this drawing are two thin lines, and the app can now read them properly.</span><button className="primary" onClick={() => set({ thick: best, edits: [], toggles: {} })}>Read the walls again</button></div>}
        <div className="sheet">
          <PlanEditor length={length} drawing={drawing} walls={walls} model={drawn} tool={tool} scale={setup.scale}
            onEdit={(e) => set({ edits: [...setup.edits, e] })} onScale={(scale) => { setTyped(''); set({ scale, metres: null }) }}
            onName={(q) => set({ names: [...(setup.names ?? []), { ...q, text: 'New room' }] })}
            onToggle={(id) => set({ toggles: { ...setup.toggles, [id]: !drawn!.exits.find((e) => e.id === id)!.open } })} />
        </div>
      </section>
      <aside>
        <p className="hint">Only needed if something was read wrong. Changing the walls, exits or scale starts again from the plan as drawn, without the fixes.</p>
        {reading ? <div className="ask info" role="status"><span>Reading the drawing…</span></div>
          : !setup.read && <div className="ask"><span>The app can read the room names on this drawing and divide the rooms properly. This replaces the names below.</span><button className="primary" onClick={read}>Read the drawing</button></div>}
        {note && <p className="hint" role="alert">{note}</p>}
        <h2>Scale</h2>
        <label>Length of the orange line
          <span className="unit"><input type="number" min="1" step="0.1" value={typed} placeholder={unit === 'ft' ? 'e.g. 60' : 'e.g. 24'} onFocus={() => setTool('scale')}
            onChange={(e) => { setTyped(e.target.value); set({ metres: toMetres(e.target.value, per) }) }} />
            <select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as 'm' | 'ft')}><option value="m">m</option><option value="ft">ft</option></select></span>
        </label>
        <p className="hint">{setup.metres && setup.read?.scale ? 'Worked out from the sizes written on the drawing. Check it against one you trust.' : setup.metres ? `Every width and distance depends on this.${door ? ` With it, the inside doors come out about ${length(door)} wide.` : ''}` : setup.read ? 'The sizes on this drawing were too small to read. Enter the real length of the orange line, which starts out across the whole building.' : 'Enter the real length. The line starts out across the whole building.'}</p>
        {looksFeet && <div className="ask"><span>The doors come out {door.toFixed(1)} m wide, about three times too big. Is this length in feet?</span><button className="primary" onClick={() => setUnit('ft')}>Yes, use feet</button></div>}
        {drawn && <><div className="row"><h2>Rooms</h2>{setup.read && !reading && <button className="link" onClick={read}>Read again</button>}</div>
          <ul className="names">{drawn.rooms.map((r) => (
            <li key={`${r.id}-${r.x.toFixed(1)}-${r.y.toFixed(1)}-${r.name}`}>
              <input aria-label={`Name of room ${r.id + 1}`} maxLength={40} defaultValue={shown(r)} placeholder={`Room ${r.id + 1}`} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} onBlur={(e) => rename(r, e.target.value.trim())} />
              <span>{unit === 'ft' ? `${Math.round(r.area / FOOT ** 2).toLocaleString('en')} sq ft` : `${r.area < 10 ? r.area.toFixed(1) : Math.round(r.area).toLocaleString('en')} m²`}</span>
              <button className="icon" aria-label={`Remove the name ${r.name}`} title="Remove name" disabled={!shown(r)} onClick={() => rename(r, '')}>×</button>
            </li>
          ))}</ul>
          {!!drawn.outside?.length && <p className="hint">Outdoors, so not counted as floor: {drawn.outside.map((o) => o.name).join(', ')}.</p>}</>}
        <h2>Wall detection</h2>
        <label>Walls are drawn as<select value={setup.thick === HOLLOW ? 'two' : 'solid'} onChange={(e) => set({ thick: e.target.value === 'two' ? HOLLOW : best || 4 })}><option value="solid">Solid lines</option><option value="two">Two thin lines</option></select></label>
        {setup.thick !== HOLLOW && <label>Ignore lines thinner than
          <span className="unit"><input type="range" min="1" max="16" value={setup.thick} onChange={(e) => set({ thick: Number(e.target.value) })} /> {setup.thick} px</span>
        </label>}
        <div className="grow" />
        {drawn && <p className="found">Found {drawn.rooms.length} {drawn.rooms.length === 1 ? 'space' : 'spaces'}, {drawn.doors.length} inside doors, {drawn.exits.filter((e) => e.open).length} usable exits or stairs and {Math.round(drawn.area).toLocaleString('en')} m² of floor.</p>}
        <button className="primary" onClick={() => go(`/plans/${plan.id}`)}>Done, burn it again</button>
      </aside>
    </main>
  )
}
