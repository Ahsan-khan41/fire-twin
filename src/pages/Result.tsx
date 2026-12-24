// The answer for one plan. It works everything out by itself, then shows who gets out, what to fix, and the same fire after fixing.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Attempt } from '../../server/engineer'
import type { BurnSummary } from '../../server/schema'
import { api } from '../api'
import { analyse, analysisKey, burnable, fixName, measurable, versions, type Analysis, type Design, type FixResult, type Outcome, type RiskMap, type RoomRisk } from '../core/risk'
import { applyPatch, check, people as headcount, type Place } from '../core/rules'
import { MAX_PEOPLE } from '../core/sim'
import type { Finding, Model, Patch } from '../core/types'
import { PlanEditor } from '../PlanEditor'
import { usePlan, type Ctx } from '../PlanLayout'
import { BurnTable, clock, Compare, CrowdNote, Notice, Split, Steps, useTitle } from '../parts'
import { Pool } from '../pool'
import { firstWork } from '../work'
import { Assumptions } from './Assumptions'
import { Engineer } from './Engineer'
import { Findings } from './Findings'
import { amount, FireView, MapView, ModelView } from './Stage'

const FOOT = 0.3048
/** The AI engineer is hidden for now. Set to true to bring it back. The AI still reads new plans and checks their exits. */
const SHOW_ENGINEER: boolean = false
type View = 'fire' | 'before' | 'after' | 'model' | 'ai' | 'aimap'
type At = { x: number; y: number }

export function ResultPage() {
  const ctx = usePlan()
  if (!ctx.work.setup.metres) return <Width {...ctx} />
  if (!ctx.drawn) return <Notice title="No rooms were found in this drawing" text="The walls may have gaps, or the drawing may be too faint. Use Correct it, at the top, to draw the missing walls." />
  return <Result {...ctx} drawn={{ model: ctx.drawn, settings: ctx.work.settings }} />
}

/** The only question the app ever has to ask: a drawing without sizes could be any size. */
function Width({ plan, drawing, walls, work, note, redraw }: Ctx) {
  useTitle(plan.name)
  const { setup } = work
  const [text, setText] = useState('')
  const [unit, setUnit] = useState(setup.unit ?? 'm')
  const line = useMemo(() => firstWork(drawing.raster, null)?.setup.scale ?? setup.scale, [drawing, setup.scale])
  const metres = Number(text) * (unit === 'ft' ? FOOT : 1), ok = metres > 0 && metres <= 10000
  return (
    <main>
      <section className="stage paper"><div className="sheet still"><PlanEditor length={() => ''} drawing={drawing} walls={walls} model={null} tool="scale" scale={line} onEdit={() => {}} onScale={() => {}} onName={() => {}} onToggle={() => {}} /></div></section>
      <aside>
        <form className="width" onSubmit={(e) => { e.preventDefault(); if (ok) redraw({ setup: { ...setup, scale: line, metres, unit } }) }}>
          <h1>How wide is this building?</h1>
          <p>No size could be read on the drawing, and the fire depends on it. Give the length of the orange line.</p>
          <label><span className="sr">Width</span><span className="unit"><input autoFocus type="number" min="0" step="any" value={text} onChange={(e) => setText(e.target.value)} placeholder={unit === 'ft' ? 'e.g. 60' : 'e.g. 24'} />
            <select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as 'm' | 'ft')}><option value="m">metres</option><option value="ft">feet</option></select></span></label>
          <button className="primary" disabled={!ok}>Continue</button>
        </form>
        {note && <p className="hint" role="alert">{note}</p>}
      </aside>
    </main>
  )
}

const worst = (m: RiskMap) => m.rooms.find((r) => r.room === m.worst)!
const whole = (v: number) => (v > 0 ? Math.max(1, Math.round(v)) : 0)
const sameFix = (p: Patch) => JSON.stringify(p)
const toFix = (d: Design) => check(d.model, d.settings).filter((f) => f.level === 'critical' || f.level === 'fix')

function Result({ plan, drawing, walls, work, note, drawn: made, update, redraw, flush }: Omit<Ctx, 'drawn'> & { drawn: Design }) {
  useTitle(plan.name)
  const { model, settings } = made
  const drawn = useMemo(() => ({ model, settings }), [model, settings])
  const chosen = work.patches as Patch[], fixed = chosen.length > 0, size = work.size
  const now = useMemo(() => versions(drawn, chosen), [drawn, chosen])
  const key = useMemo(() => analysisKey(drawn, now.patches, size), [drawn, now, size])
  const current = fixed ? now.after : drawn

  const [saved, setSaved] = useState<Analysis | null | undefined>()
  const [running, setRunning] = useState<{ done: number; total: number; rooms: RoomRisk[]; before?: RiskMap } | null>(null)
  const [error, setError] = useState('')
  const [tries, setTries] = useState(0)
  const [burns, setBurns] = useState<BurnSummary[] | null>(null)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    api.risk(plan.id).then((r) => { if (live.current) setSaved(r) }, (e) => { if (live.current) { setSaved(null); setError(e.message) } })
    api.burns(plan.id).then((b) => { if (live.current) setBurns(b) }, () => {})
    return () => { live.current = false }
  }, [plan.id])

  const a = saved?.key === key ? saved : null
  // What was measured on the plan as drawn still holds when only the fixes change.
  const known = useMemo(() => (saved && analysisKey(drawn, saved.patches, size) === saved.key ? saved : null), [saved, drawn, size])
  const base = known?.base
  // The worst room is burned again with more people, and that better figure is the one shown everywhere.
  const before = useMemo(() => (known ? { ...known.before, rooms: known.before.rooms.map((r) => (r.room === known.before.worst ? { ...r, ...known.base } : r)) } : running?.before), [known, running?.before])
  const deadliest = before && worst(before)

  /** Adds one burn to the plan's history, with a recording to replay. */
  const keep = useCallback(async (label: string, d: Design, fire: At) => {
    const pool = new Pool(1), people = headcount(d.model, d.settings)
    try {
      const { result, runs } = await pool.burn({ ...d, people, fire: { x: fire.x, y: fire.y }, size })
      const b = await api.addBurn(plan.id, { label, settings: d.settings, size, fire: { x: fire.x, y: fire.y }, people, runs }, { result, ...d, walls })
      if (live.current) setBurns((q) => (q?.some((x) => x.id === b.id) ? q : [...(q ?? []), b]))
    } catch (e) { if (live.current) setError(`This burn is not in the history. ${(e as Error).message}`) } finally { pool.close() }
  }, [plan.id, size, walls])

  // Runs by itself whenever there is no result for the design on screen. Leaving or changing the design stops it.
  const start = useRef({ known, saved })
  start.current = { known, saved }
  useEffect(() => {
    if (saved === undefined || start.current.saved?.key === key) { setRunning(null); return }
    const pool = new Pool(), old = start.current.known
    let on = true
    setError(''); setRunning({ done: 0, total: 1, rooms: [] })
    const step = (f: (r: NonNullable<typeof running>) => NonNullable<typeof running>) => { if (on) setRunning((r) => r && f(r)) }
    analyse(drawn, chosen, size, async (job) => {
      const s = await pool.run(job)
      step((r) => ({ ...r, done: r.done + 1 }))
      return s
    }, {
      total: (total) => step((r) => ({ ...r, total })),
      room: (q) => { if (!old) step((r) => ({ ...r, rooms: [...r.rooms, q] })) },
      before: (m) => step((r) => ({ ...r, before: m })),
    }, old ?? undefined).then(async (found) => {
      if (!on) return
      setSaved(found); setRunning(null)
      if (!old) fresh.current = true
      await flush()
      await api.saveRisk(plan.id, found)
    }).catch((e) => { if (on) { setRunning(null); setError((e as Error).message) } }).finally(() => pool.close())
    return () => { on = false; pool.close() }
    // `key` stands for the drawing, settings, fixes and fire type.
  }, [saved === undefined, key, tries]) // eslint-disable-line
  // The plan as drawn goes into the history once it is measured, also if the page was left before that burn was saved.
  const fresh = useRef(false), noted = useRef(''), drawnKey = useMemo(() => analysisKey(drawn, [], size), [drawn, size])
  useEffect(() => {
    if (!known || running || !burns || noted.current === drawnKey || !(fresh.current || !burns.length)) return
    noted.current = drawnKey; fresh.current = false
    void keep('As drawn', drawn, worst(known.before))
  }, [known, running, burns, drawnKey, drawn, keep])
  // Accepted fixes go into the history once, when their result is ready.
  const owe = useRef(false)
  useEffect(() => { if (fixed && a && owe.current) { owe.current = false; void keep(toFix(now.after).length ? 'Partly fixed' : 'Fixed', now.after, worst(a.before)) } }, [fixed, a, now, keep])

  const findings = useMemo(() => check(current.model, current.settings), [current])
  const problems = findings.filter((f) => f.level === 'critical' || f.level === 'fix')
  // Kept with the plan so the list of plans can show it
  useEffect(() => { if (work.toFix !== problems.length) update({ toFix: problems.length }) }, [work.toFix, problems.length, update])

  const lost = fixed ? (a ? worst(a.after).lost : null) : known && before ? worst(before).lost : null
  useEffect(() => { if (lost !== null && work.lost !== lost) update({ lost }) }, [work.lost, lost, update])

  // --- What the fixes achieve
  const results = useMemo(() => {
    const m = new Map<string, FixResult>()
    if (known) for (const f of check(drawn.model, drawn.settings)) if (f.fix && measurable(f.fix.patch) && !m.has(sameFix(f.fix.patch))) {
      const r = known.fixes.find((q) => q.label === fixName(f))
      if (r) m.set(sameFix(f.fix.patch), r)
    }
    return m
  }, [known, drawn])
  const effect = (f: Finding) => (f.fix && results.get(sameFix(f.fix.patch))) || null
  const saves = (f: Finding) => { const r = effect(f); return r && base ? base.lost - r.lost : 0 }
  const says = (f: Finding) => {
    const r = effect(f), n = saves(f)
    if (n >= 0.5) return `Fixing it alone gets ${whole(n).toLocaleString('en')} more ${whole(n) === 1 ? 'person' : 'people'} out in time`
    if (r?.clear && base?.clear && base.clear - r.clear >= 5) return `Fixing it gets everyone out ${clock(base.clear - r.clear)} sooner`
    if (!f.fix) return 'Cannot be fixed for you. Open it to see why'
    return measurable(f.fix.patch) && running && !known ? 'The safety code asks for this. Testing the fix…' : 'The safety code asks for this'
  }
  const list = [...problems].sort((p, q) => saves(q) - saves(p) || Number(q.level === 'critical') - Number(p.level === 'critical'))
  // Once the fixes get everyone out there is nothing left for an extra to improve.
  const extras = fixed && !(a && worst(a.after).lost) ? [] : findings.filter((f) => f.level === 'ok' && f.fix && saves(f) >= 0.5)

  // --- What is on the stage
  const [picked, setPicked] = useState<{ view: View; fire?: At & { name: string; room?: number } } | null>(null)
  const [marked, setMarked] = useState<{ id: string; place: Place } | null>(null)
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  useEffect(() => { setPicked(null); setMarked(null); setAttempt(null) }, [key, fixed])
  const aiDesign = useMemo(() => attempt && attempt.patches.reduce((d, p) => applyPatch(d.model, d.settings, p), drawn), [attempt, drawn])
  const keyOf = (q: Attempt) => analysisKey(drawn, q.patches, size)
  const view: View = !before ? 'before' : picked?.view ?? 'fire'
  const point = (id: string, place: Place) => { setMarked({ id, place }); setPicked({ view: 'model' }); toStage() }
  const show = (v: View) => { setMarked(null); setPicked({ view: v }) }
  const fire = picked?.fire ?? deadliest
  // Each side plays the very run its number comes from, so the picture and the number always agree.
  const place = picked?.fire ? picked.fire.room : deadliest?.room
  const seed = before?.rooms.find((r) => r.room === place)?.seed, later = a?.after.rooms.find((r) => r.room === place)
  const seedAfter = later?.lost ? later.seed : seed
  const takes = useMemo(() => {
    const one = { title: fixed ? 'Before' : 'As drawn', design: drawn, seed }
    return fixed ? [one, { title: 'After', design: now.after, seed: seedAfter }] : [one]
  }, [drawn, now, fixed, seed, seedAfter])
  // An AI design is shown the same way: the deadliest fire as drawn, and the same fire in its design.
  const aiFire = known && worst(known.before)
  const aiTakes = useMemo(() => {
    const to = attempt?.map.rooms.find((r) => r.room === aiFire?.room)
    return aiDesign && attempt ? [{ title: 'Before', design: drawn, seed: aiFire?.seed }, { title: `AI design ${attempt.n}`, design: aiDesign, seed: to?.lost ? to.seed : aiFire?.seed }] : null
  }, [aiDesign, attempt, aiFire, drawn])
  const [spot, setSpot] = useState<At | null>(null)
  useEffect(() => setSpot(null), [key])

  const fix = (patches: Patch[]) => { owe.current = patches.length > 0; update({ patches: patches as typeof work.patches, lost: null }) }
  const fixAll = () => fix([...(fixed ? chosen : []), ...versions(current, []).patches])
  const useAttempt = (q: Attempt) => {
    // The AI's design was burned with the same people, so its map takes the place of the old "after" map.
    const next = { ...known!, key: keyOf(q), after: q.map, patches: q.patches }
    setSaved(next)
    fix(q.patches)
    api.saveRisk(plan.id, next).catch((e) => setError(`This result is not saved. ${e.message}`))
  }

  const rooms = burnable(model).length, crowd = Math.min(MAX_PEOPLE, headcount(model, settings))
  const top = Math.max(0, ...(before ? before.rooms : running?.rooms ?? []).map((r) => r.lost), a ? worst(a.after).lost : 0, attempt ? worst(attempt.map).lost : 0)
  const name = (r: { room: number }) => model.rooms[r.room].name
  const soFar = !before && running?.rooms.length ? [...running.rooms].sort((p, q) => q.lost - p.lost)[0] : null
  const tabs: [View, string][] = [['fire', picked?.fire ? `Fire in ${picked.fire.name}` : fixed ? 'Before and after' : 'Deadliest fire'], ['before', fixed ? 'Every room, before' : 'Every room'], ...(fixed && a ? [['after', 'Every room, after'] as [View, string]] : []), ['model', '3D plan'], ...(attempt ? [['ai', `AI design ${attempt.n}`], ['aimap', 'AI, every room']] as [View, string][] : [])]

  return (
    <main>
      <section className="stage">
        {view === 'ai' && aiTakes && aiFire ? <FireView key={`ai${attempt!.n}`} takes={aiTakes} fire={aiFire} size={size} />
          : view === 'fire' && fire ? <FireView key={`${key}${fixed}`} takes={takes} fire={fire} size={size} />
          : view === 'model' ? <ModelView design={current} marker={marked?.place ?? null} spot={spot} onSpot={setSpot}
              onBurn={() => { setPicked({ view: 'fire', fire: { ...spot!, name: 'your spot' } }); void keep('Your own spot', current, spot!) }} />
          : <MapView design={view === 'aimap' && aiDesign ? aiDesign : view === 'after' && a ? now.after : drawn} top={top} focus={before && view === 'before' ? before.worst : undefined}
              rooms={(view === 'aimap' && attempt ? attempt.map : view === 'after' && a ? a.after : before)?.rooms ?? running?.rooms ?? NONE} />}
        {before && <div className="switch" role="group" aria-label="View">{tabs.map(([v, l]) => <button key={v} aria-pressed={view === v} className={view === v ? 'on' : ''} onClick={() => (v === 'fire' && view !== 'fire' ? setPicked(null) : show(v))}>{l}</button>)}</div>}
      </section>
      <aside>
        {!deadliest ? <>
          <h1>{error ? 'The burn stopped' : 'Checking your building'}</h1>
          {error ? <button className="primary" onClick={() => setTries(tries + 1)}>Try again</button> : <>
            <Steps steps={[
              { label: 'Read the drawing', state: 'done', detail: `${model.rooms.length} ${model.rooms.length === 1 ? 'room' : 'rooms'}, ${Math.round(model.area).toLocaleString('en')} m²` },
              { label: 'Built it in 3D', state: 'done' },
              { label: 'Checked it against the code', state: 'done', detail: problems.length ? `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'} found` : 'Nothing to fix' },
              { label: 'Burning every room', state: 'now', detail: `${running?.rooms.length ?? 0} of ${rooms} rooms done` },
              { label: 'Test each fix', state: 'next' },
            ]} />
            {soFar && <p className="hint">{soFar.lost > 0 ? <>Worst so far: a fire in <b>{name(soFar)}</b>, where {whole(soFar.lost).toLocaleString('en')} of {crowd.toLocaleString('en')} people are not out after 8 minutes.</> : 'So far, everyone gets out.'}</p>}
          </>}
        </> : <Verdict before={before!} after={fixed ? a?.after ?? null : null} fixed={fixed} problems={problems.length} crowd={crowd} all={headcount(model, settings)} name={name} />}
        {deadliest && fixed && a && base && <div className="result"><Compare before={base} after={same(a)} /><p className="hint">People, when the fire starts in {name(deadliest)}.</p></div>}
        {deadliest && <CrowdNote people={headcount(model, settings)} />}
        {error && <p className="error" role="alert">{error}{deadliest && !a && !running && <> <button className="link" onClick={() => setTries(tries + 1)}>Try again</button></>}</p>}
        {note && <p className="hint" role="alert">{note}</p>}
        <Doubts drawing={drawing} work={work} model={model} redraw={redraw} onShow={(id, at) => point(id, { at: [at] })} />
        {deadliest && <>
          {running && <div className="progress" role="status"><progress max={running.total} value={running.done} /><span>{fixed ? 'Burning the fixed design' : 'Testing each fix'}: {running.done} of {running.total} burns</span></div>}
          {list.some((f) => f.fix) && <button className="burn big" onClick={fixAll}>{fixed ? 'Fix the rest and burn again' : 'Fix everything and burn again'}</button>}
          {!list.some((f) => f.fix) && extras[0] && !running && <button className="burn big" onClick={() => fix([...chosen, extras[0].fix!.patch])}>{extras[0].fix!.label} and burn again</button>}
          {fixed && <button onClick={() => fix([])}>Undo the fixes</button>}
          {list.length > 0 && <><h2>What to fix, worst first</h2>
            <Findings items={list} says={says} open={marked?.id} busy={!!running && !known} model={current.model} onShow={point} onFix={(p) => fix([...chosen, p])} /></>}
          {extras.length > 0 && <><h2>Not required, but it helps</h2>
            <Findings items={extras} title={(f) => f.fix!.label} says={(f) => `By itself it gets ${whole(saves(f)).toLocaleString('en')} more ${whole(saves(f)) === 1 ? 'person' : 'people'} out in time, in the plan as drawn`} busy={!!running && !known} open={marked?.id} model={current.model} onShow={point} onFix={(p) => fix([...(fixed ? chosen : []), p])} /></>}
        </>}
        <Assumptions key={JSON.stringify([settings, size])} model={model} />
        {deadliest && <>
          <More title="Every room" count={before!.rooms.length}>
            <table className="rooms">
              <thead><tr><th>Fire starts in</th>{fixed ? <><th>Before</th>{a && <th>After</th>}</> : <><th>Collapsed</th><th>Still inside</th></>}</tr></thead>
              <tbody>{[...before!.rooms].sort((p, q) => q.lost - p.lost).map((r) => {
                const later = fixed && a?.after.rooms.find((q) => q.room === r.room)
                return <tr key={r.room} onClick={() => { setMarked(null); setPicked({ view: 'fire', fire: { x: r.x, y: r.y, name: name(r), room: r.room } }); toStage() }}>
                  <td><button className="link" title="Watch this fire">{name(r)}</button></td>{fixed ? <><Cell o={r} />{later && <Cell o={later} />}</> : [r.down ?? 0, r.lost - (r.down ?? 0)].map((v, i) => <td key={i} className={v ? 'bad' : 'good'}>{amount(v)}</td>)}</tr>
              })}</tbody>
            </table>
            <p className="hint">People not out after 8 minutes. Click a room to watch that fire.</p>
          </More>
          {(['unknown', 'ok'] as const).map((l) => { const items = findings.filter((f) => f.level === l && !extras.includes(f)); return items.length > 0 && <More key={l} title={l === 'ok' ? 'Already fine' : 'Check these yourself, a drawing cannot show them'} count={items.length}><Findings items={items} model={current.model} onShow={point} open={marked?.id} /></More> })}
          {!!burns?.length && <More title="Past burns" count={burns.length}><BurnTable burns={burns} /></More>}
          {SHOW_ENGINEER && known && !running && <Engineer drawn={drawn} runKey={drawnKey} size={size} before={known.before} shown={view === 'ai' || view === 'aimap' ? attempt : null}
            inUse={(q) => fixed && keyOf(q) === key} onShow={(q, clicked) => { setAttempt(q); show('ai'); if (clicked) toStage() }} onUse={useAttempt} />}
          <p className="hint">Each room is burned 3 times and each fix 5 times, with people in different places. Every number is the worst of those, to be on the safe side. Each burn follows everyone on the floor for 8 minutes. This compares designs. It does not predict a real fire. Checked against the Building Code of Pakistan, Fire Safety Provisions 2016, for new buildings. A licensed fire engineer must confirm the design.</p>
        </>}
      </aside>
    </main>
  )
}
/** In a narrow window the model is above the text, so a click that changes it must bring it back into view. */
const toStage = () => setTimeout(() => document.querySelector('.stage')?.scrollIntoView({ block: 'nearest' }), 60)
const NONE: RoomRisk[] = []
/** The deadliest fire as drawn, after the fixes */
const same = (a: Analysis) => a.after.rooms.find((r) => r.room === a.before.worst)!

/** Everyone not out, with the collapsed among them named */
const Cell = ({ o }: { o: Outcome }) => <td className={o.lost ? 'bad' : 'good'}>{amount(o.lost)}{!!o.down && <small>{amount(o.down)} collapsed</small>}</td>

const More = ({ title, count, children }: { title: string; count: number; children: React.ReactNode }) => <details><summary className="group"><span>{title} <em>{count}</em></span></summary>{children}</details>

function Verdict({ before, after, fixed, problems, crowd, all, name }: { before: RiskMap; after: RiskMap | null; fixed: boolean; problems: number; crowd: number; all: number; name: (r: RoomRisk) => string }) {
  if (fixed && !after) return <div className="verdict"><h1>Burning the fixed design</h1><p>The same fires, in every room again.</p></div>
  const w = worst(after ?? before), n = whole(w.lost), left = `${problems} ${problems === 1 ? 'thing does' : 'things do'} not meet the safety code`
  return n ? <div className="verdict bad"><h1>{fixed ? 'Still not safe' : 'Not safe yet'}: {n.toLocaleString('en')} of {crowd.toLocaleString('en')} people are not out after 8 minutes</h1><p>This happens if the fire starts in <b>{name(w)}</b>, the worst place for it. <Split {...w} />.{!!problems && ` ${left}.`}</p></div>
    // Never "everyone" when only part of the crowd could be followed
    : problems || all > crowd ? <div className="verdict warn"><h1>{all > crowd ? `All ${crowd.toLocaleString('en')} people we could simulate got out` : 'Everyone gets out'}{problems ? `, but ${left}` : ''}</h1><p>We burned every room, and nobody was left behind.</p></div>
      : <div className="verdict good"><h1>Everyone gets out, and nothing is left to fix</h1><p>We burned every room{fixed ? ' again, with the fixes' : ''}, and nobody was left behind.</p></div>
}

/** The few things only a person can settle, each with its answer beside it */
function Doubts({ work, model, drawing, redraw, onShow }: { drawing: Ctx['drawing']; work: Ctx['work']; model: Model; redraw: Ctx['redraw']; onShow: (id: string, at: At) => void }) {
  const { setup, settings } = work, { checked } = setup, g = model.grid
  // Doors three times too wide mean feet were taken for metres.
  const inside = model.doors, widths = (inside.length > 2 ? inside : [...inside, ...model.exits.filter((e) => e.kind === 'door')]).map((d) => d.width).sort((a, b) => a - b)
  const door = widths[Math.floor(widths.length / 2)] ?? 0
  const at = (q: At) => ({ x: (q.x - g.px0) * g.mPerPx, y: (q.y - g.py0) * g.mPerPx })
  const answer = (i: number, open?: boolean) => {
    const q = checked!.asks[i]
    redraw({ setup: { ...setup, toggles: q.id && open !== undefined ? { ...setup.toggles, [q.id]: open } : setup.toggles, checked: { ...checked!, asks: checked!.asks.filter((_, k) => k !== i) } } })
  }
  return (
    <>
      {setup.unit !== 'ft' && door > 1.9 && door * FOOT > 0.5 && <div className="ask"><span>The doors come out {door.toFixed(1)} m wide, about three times too big. Is this drawing in feet?</span>
        <button onClick={() => redraw({ setup: { ...setup, unit: 'ft', metres: setup.metres! * FOOT, checked: undefined }, settings: settings.height > 6 ? { ...settings, height: Math.max(2.3, settings.height * FOOT) } : settings })}>Yes, it is in feet</button></div>}
      {checked?.asks.map((q, i) => {
        const stair = q.kind === 'stair'
        return (
          <div key={`${q.id}${q.x}${q.y}`} className="ask">
            <div className="what"><Crop from={drawing} at={q} size={7 / g.mPerPx} />
              <span>{q.id ? <><b>{stair ? 'Can people use this stair to get out?' : 'Can people walk out through here?'}</b>{stair ? 'We found a stair here, but the drawing does not make clear where it leads.' : 'There is a gap in the outside wall. It could be a door, or just a window.'}</>
                : <><b>Is there {stair ? 'a stair' : 'an exit'} here?</b>The AI thinks so, but we did not find one. If there is, press “Correct it” at the top and add it.</>}</span></div>
            <div className="row"><button className="link" onClick={() => onShow(`ask${i}`, at(q))}>Show me where</button>{q.id ? <><button onClick={() => answer(i, true)}>Yes</button><button onClick={() => answer(i, false)}>No</button></> : <button onClick={() => answer(i)}>No, hide this</button>}</div>
          </div>
        )
      })}
      {!!checked?.removed.length && <p className="hint">The AI double-checked the exits. It stopped counting {checked.removed.map((r) => r.id).join(', ')}, because people cannot get out that way. If that is wrong, press “Correct it” at the top.</p>}
    </>
  )
}

/** The bit of the uploaded drawing a question is about, with the spot ringed */
function Crop({ from, at, size }: { from: Ctx['drawing']; at: At; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!, q = c.getContext('2d')!, k = c.width / size
    q.fillStyle = '#fff'; q.fillRect(0, 0, c.width, c.height)
    q.drawImage(from.canvas, at.x - size / 2, at.y - size / 2, size, size, 0, 0, c.width, c.height)
    q.strokeStyle = '#e5190b'; q.lineWidth = 5
    q.beginPath(); q.arc(c.width / 2, c.height / 2, Math.min(c.width * 0.4, (size * k) / 5), 0, 7); q.stroke()
  }, [from, at, size])
  return <canvas ref={ref} className="crop" width={192} height={192} role="img" aria-label="This spot on your drawing" />
}
