// Runs burns in worker threads, so the server keeps answering while the AI engineer tests designs.
import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import type { Run } from '../src/core/risk'
import type { Summary } from '../src/core/sim'

interface Task { job: Parameters<Run>[0]; done: (s: Summary) => void; fail: (e: Error) => void }

export function burnPool(size = Number(process.env.BURN_WORKERS) || Math.min(6, Math.max(1, availableParallelism() - 2))) {
  const idle: Worker[] = [], all = new Set<Worker>(), queue: Task[] = [], active = new Set<Task>()
  let closed = false
  const next = () => {
    if (closed || !queue.length) return
    let w = idle.pop()
    if (!w) {
      if (all.size >= size) return
      w = new Worker(new URL('./burn-worker.mjs', import.meta.url), { execArgv: [] })
      all.add(w)
    }
    const worker = w, t = queue.shift()!
    active.add(t)
    const clean = () => { active.delete(t); worker.off('message', ok); worker.off('error', bad) }
    const ok = (s: Summary) => { clean(); idle.push(worker); t.done(s); next() }
    const bad = (e: Error) => { clean(); all.delete(worker); t.fail(e); next() }
    worker.on('message', ok); worker.on('error', bad)
    worker.postMessage(t.job)
  }
  const run: Run = (job) => new Promise((done, fail) => {
    if (closed) return fail(new Error('Stopped'))
    queue.push({ job, done, fail }); next()
  })
  return { run, close: () => { closed = true; [...queue.splice(0), ...active].forEach((t) => t.fail(new Error('Stopped'))); all.forEach((w) => void w.terminate()) } }
}
