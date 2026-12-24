// Playback of a recorded burn: the clock, and the play, timeline and speed controls.
import { useEffect, useRef, useState } from 'react'
import { FRAME, type Result } from './core/sim'

/** Runs a clock from 0 to `end` seconds. `show` is called on every animation frame. */
export function useClip(end: number, show: (t: number) => void) {
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(4)
  const now = useRef(0)
  const latest = useRef(show)
  latest.current = show
  useEffect(() => {
    if (!playing) return
    let raf = 0, last = performance.now(), ui = 0
    const tick = (ms: number) => {
      now.current = Math.min(end, now.current + Math.min(0.1, Math.max(0, ms - last) / 1000) * speed)
      last = ms
      latest.current(now.current)
      if (ms - ui > 90) { ui = ms; setT(now.current) }
      if (now.current >= end) { setT(end); setPlaying(false); return }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, end])
  const seek = (v: number) => { now.current = v; setT(v); latest.current(v) }
  return { t, end, playing, setPlaying, speed, setSpeed, seek }
}

export function ClipControls({ clip }: { clip: ReturnType<typeof useClip> }) {
  const { t, end, playing, setPlaying, speed, setSpeed, seek } = clip
  return (
    <>
      <button className="round" aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (t >= end) seek(0); setPlaying(!playing) }}><svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden><path d={playing ? 'M3 2h3v10H3zM8 2h3v10H8z' : 'M3.500 1.500v11l9-5.500z'} /></svg></button>
      <input type="range" aria-label="Time" min="0" max={end} step="0.5" value={t} onChange={(e) => { setPlaying(false); seek(Number(e.target.value)) }} />
      <select aria-label="Speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[1, 2, 4, 8].map((v) => <option key={v} value={v}>{v}×</option>)}</select>
    </>
  )
}

/** How many people are not yet moving, walking, out and overcome at time t */
export function count(r: Result, t: number) {
  const f = Math.min(r.frames - 1, Math.floor(t / FRAME)), out = [0, 0, 0, 0]
  for (let p = 0; p < r.nPeople; p++) out[r.state[f * r.nPeople + p]]++
  return out
}
