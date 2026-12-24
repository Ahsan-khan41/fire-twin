import { placeOf, type Place } from '../core/rules'
import type { Finding, Model, Patch } from '../core/types'

/** Problems as single lines. Opening one explains it, points to it on the building and offers that fix alone. */
export function Findings({ items, title = (f) => f.title, says, open, busy, model, onShow, onFix }: {
  items: Finding[]; title?: (f: Finding) => string; says?: (f: Finding) => string; open?: string; busy?: boolean; model: Model; onShow: (id: string, place: Place) => void; onFix?: (p: Patch) => void
}) {
  const show = (f: Finding) => { const p = placeOf(f, model); if (p) onShow(f.id, p) }
  return (
    <ul className="findings">{items.map((f) => (
      <li key={f.id} className={`${f.level} ${open === f.id ? 'on' : ''}`}><i aria-hidden />
        <details name="finding" onToggle={(e) => { if (e.nativeEvent.newState === 'open') show(f) }}>
          <summary><b>{title(f)}</b>{says && <span>{says(f)}</span>}</summary>
          <p>{f.detail}</p>
          {placeOf(f, model) && <button className="where" onClick={() => show(f)}>Show me where</button>}
          <footer><span>{f.clause.startsWith('Table') ? f.clause : `Clause ${f.clause}`}</span>{f.fix && onFix && <button disabled={busy} onClick={() => onFix(f.fix!.patch)}>{f.fix.label}</button>}</footer>
        </details>
      </li>
    ))}</ul>
  )
}
