// The sounds of a burn: the evacuation signal while an alarm rings, and hissing water while sprinklers spray. Both are made here, so there are no files to load.
import { useEffect, useRef, useState } from 'react'
import type { Summary } from './core/sim'

const KEY = 'firetwin-muted'

class Siren {
  private ctx = new AudioContext()
  private alarm = this.loop(this.beeps(), 0)
  private water = this.loop(this.hiss(), 1800)
  constructor() { window.addEventListener('pointerdown', this.wake); window.addEventListener('keydown', this.wake) }

  set(alarm: boolean, water: boolean) {
    if (alarm || water) this.wake()
    const now = this.ctx.currentTime
    // Water sits under the alarm, so both can be told apart.
    this.alarm.gain.setTargetAtTime(alarm ? 0.16 : 0, now, 0.02)
    this.water.gain.setTargetAtTime(water ? (alarm ? 0.07 : 0.1) : 0, now, 0.15)
  }
  close() { window.removeEventListener('pointerdown', this.wake); window.removeEventListener('keydown', this.wake); void this.ctx.close() }

  /** Browsers keep a page silent until the first click on it. */
  private wake = () => { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}) }
  private loop(buffer: AudioBuffer, lowest: number) {
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain()
    s.buffer = buffer; s.loop = true; g.gain.value = 0
    if (lowest) { const f = this.ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = lowest; s.connect(f).connect(g) } else s.connect(g)
    g.connect(this.ctx.destination)
    s.start()
    return g
  }
  /** Three half-second beeps and a pause, the pattern fire alarms use for "leave the building" */
  private beeps() {
    const r = this.ctx.sampleRate, b = this.ctx.createBuffer(1, r * 4, r), d = b.getChannelData(0)
    for (let i = 0; i < d.length; i++) {
      const t = i / r, n = Math.floor(t), into = t - n
      if (n > 2 || into > 0.5) continue
      const edge = Math.min(1, into / 0.008, (0.5 - into) / 0.008), w = 2 * Math.PI * 950 * t
      d[i] = edge * (Math.sin(w) + 0.35 * Math.sin(3 * w) + 0.15 * Math.sin(5 * w)) * 0.7
    }
    return b
  }
  private hiss() {
    const r = this.ctx.sampleRate, b = this.ctx.createBuffer(1, r * 3, r), d = b.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    return b
  }
}

/** Sounds whatever is going off at time `t` while the burn plays. Returns the button that mutes it, or nothing if this burn is silent. */
export function useSound(t: number, playing: boolean, burns: Summary[]) {
  const [muted, setMuted] = useState(() => { try { return localStorage.getItem(KEY) === '1' } catch { return false } })
  const [hidden, setHidden] = useState(document.hidden)
  const siren = useRef<Siren | null>(null)
  const on = (at: number | null) => at !== null && t >= at, live = playing && !muted && !hidden
  const alarm = live && burns.some((b) => on(b.detected)), water = live && burns.some((b) => on(b.sprinkler))
  useEffect(() => { if (alarm || water) siren.current ??= new Siren(); siren.current?.set(alarm, water) }, [alarm, water])
  useEffect(() => {
    const see = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', see)
    return () => { document.removeEventListener('visibilitychange', see); siren.current?.close(); siren.current = null }
  }, [])
  if (!burns.some((b) => b.detected !== null || b.sprinkler !== null)) return null
  const label = muted ? 'Turn the sound on' : 'Mute'
  return (
    <button className="round" title={label} aria-label={label} aria-pressed={muted} onClick={() => { setMuted(!muted); try { localStorage.setItem(KEY, muted ? '0' : '1') } catch { /* private window */ } }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={`M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z${muted ? 'M16 9.500l5 5m0-5-5 5' : 'M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11'}`} /></svg>
    </button>
  )
}
