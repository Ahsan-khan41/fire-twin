// Runs burns on several processor cores at once, keeping two free so the computer stays responsive.
import type { Run } from './core/risk'
import type { Burn, SimInput } from './core/sim'

interface Task { ask: object; done: (v: never) => void; fail: (e: Error) => void }

export class Pool {
  private idle: Worker[] = []
  private all: Worker[] = []
  private queue: Task[] = []
  private closed = false
  private readonly size: number
  constructor(size = Math.min(6, Math.max(1, (navigator.hardwareConcurrency || 4) - 2))) { this.size = size }

  run: Run = (job) => this.ask({ run: job })
  /** With a seed, records exactly that run. Without one, tries several and records the worst. */
  burn = (job: Omit<SimInput, 'seed' | 'record'>, seed?: number) => this.ask<Burn>({ burn: job, seed })

  close() { this.closed = true; this.all.forEach((w) => w.terminate()); this.queue = [] }

  private ask<T>(ask: object) {
    return new Promise<T>((done, fail) => { this.queue.push({ ask, done: done as Task['done'], fail }); this.next() })
  }
  private next() {
    if (this.closed || !this.queue.length) return
    let w = this.idle.pop()
    if (!w) {
      if (this.all.length >= this.size) return
      w = new Worker(new URL('./core/worker.ts', import.meta.url), { type: 'module' })
      this.all.push(w)
    }
    const worker = w, t = this.queue.shift()!
    worker.onmessage = (e) => { this.idle.push(worker); t.done(e.data.value as never); this.next() }
    worker.onerror = () => {
      worker.terminate()
      this.all = this.all.filter((q) => q !== worker)
      t.fail(new Error('The burn could not be calculated.'))
      this.next()
    }
    worker.postMessage({ id: 0, ...t.ask })
  }
}
