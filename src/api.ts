import type { BurnSummary, NewBurn, PlanDetail, PlanSummary, Work } from '../server/schema'
import { pack, unpack } from './core/pack'
import type { Result } from './core/sim'
import type { Model, Settings } from './core/types'

/** Everything needed to replay a burn exactly, even if the plan is changed later */
export interface Recording { result: Result; model: Model; settings: Settings; walls: Uint8Array }

async function call(path: string, init?: RequestInit): Promise<Response> {
  let r: Response
  try { r = await fetch(`/api${path}`, init) } catch { throw new Error('The FireTwin server is not responding. Check that it is running.') }
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => null))?.error ?? 'Something went wrong on the server.'), { status: r.status })
  return r
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

const EXT: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif' }

/** The save in progress. Reads wait for it, so leaving a page mid-save never shows old data. */
let saving: Promise<unknown> = Promise.resolve()

export const api = {
  plans: async (): Promise<PlanSummary[]> => { await saving; return (await call('/plans')).json() },
  plan: async (id: string): Promise<PlanDetail> => { await saving; return (await call(`/plans/${encodeURIComponent(id)}`)).json() },
  file: async (id: string) => (await call(`/plans/${encodeURIComponent(id)}/file`)).blob(),
  addPlan: async (file: Blob, name: string): Promise<PlanDetail> =>
    (await call(`/plans?name=${encodeURIComponent(name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || EXT[name.split('.').pop()!.toLowerCase()] || 'application/octet-stream' } })).json(),
  savePlan: async (id: string, work: Work) => {
    const save = call(`/plans/${id}`, json('PUT', work))
    saving = save.catch(() => {})
    await save
  },
  burns: async (id: string): Promise<BurnSummary[]> => (await call(`/plans/${id}/burns`)).json(),
  addBurn: async (id: string, burn: Omit<NewBurn, 'recording'>, recording: Recording): Promise<BurnSummary> =>
    (await call(`/plans/${id}/burns`, json('POST', { ...burn, recording: await base64(await pack(recording)) }))).json(),
  recording: async (id: string, burn: string) =>
    unpack<Recording>(new Uint8Array(await (await call(`/plans/${id}/burns/${encodeURIComponent(burn)}/recording`)).arrayBuffer())),
}

const base64 = (data: Uint8Array) => new Promise<string>((done, fail) => {
  const r = new FileReader()
  r.onload = () => done((r.result as string).split(',')[1])
  r.onerror = () => fail(r.error)
  r.readAsDataURL(new Blob([data as Uint8Array<ArrayBuffer>]))
})
