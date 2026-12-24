import { burn, simulate, type SimInput } from './sim'

type Ask = { id: number } & ({ burn: Omit<SimInput, 'seed' | 'record'>; repeats?: number; seed?: number } | { run: Omit<SimInput, 'record'> })

self.onmessage = (e: MessageEvent<Ask>) => {
  const post = (self as unknown as Worker).postMessage.bind(self)
  const q = e.data
  if ('run' in q) { post({ id: q.id, value: simulate({ ...q.run, record: false }).summary }); return }
  const b = q.seed ? { result: simulate({ ...q.burn, seed: q.seed, record: true }), runs: [] } : burn(q.burn, q.repeats)
  const r = b.result
  post({ id: q.id, value: b }, [r.layer, r.vis, r.temp, r.hrr, r.px, r.py, r.state, r.arrival].map((a) => a.buffer as ArrayBuffer))
}
