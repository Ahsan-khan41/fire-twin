import { burn } from './sim'

self.onmessage = (e: MessageEvent) => {
  const b = burn(e.data.input)
  const r = b.result
  const buffers = [r.layer, r.vis, r.temp, r.hrr, r.px, r.py, r.state, r.arrival].map((a) => a.buffer as ArrayBuffer)
  ;(self as unknown as Worker).postMessage({ id: e.data.id, burn: b }, buffers)
}
