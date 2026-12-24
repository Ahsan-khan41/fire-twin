import type { EngineerEvent } from '../server/engineer'
import type { BurnSummary, EngineerRun, NewBurn, PlanDetail, PlanSummary, VerifyRequest, Work } from '../server/schema'
import type { Verdict } from '../server/verify'
import type { Text } from './core/labels'
import { pack, unpack } from './core/pack'
import type { Analysis, Design } from './core/risk'
import type { FireSize, Result } from './core/sim'
import type { Model, Settings } from './core/types'

/** Everything needed to replay a burn exactly, even if the plan is changed later */
export interface Recording { result: Result; model: Model; settings: Settings; walls: Uint8Array }

/** Sent when the server wants a sign-in, so the sign-in page can be shown */
export const SIGNED_OUT = 'firetwin-signed-out'

async function call(path: string, init?: RequestInit): Promise<Response> {
  let r: Response
  try { r = await fetch(`/api${path}`, init) } catch { throw new Error('The FireTwin server is not responding. Check that it is running.') }
  if (r.status === 401 && path !== '/login') dispatchEvent(new Event(SIGNED_OUT))
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => null))?.error ?? 'Something went wrong on the server.'), { status: r.status })
  return r
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

const EXT: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif' }

/** The save in progress. Reads wait for it, so leaving a page mid-save never shows old data. */
let saving: Promise<unknown> = Promise.resolve()

export const api = {
  /** `needed` is true only when the app is online */
  session: async (): Promise<{ needed: boolean; in: boolean }> => (await call('/session')).json(),
  login: async (password: string) => { await call('/login', json('POST', { password })) },
  logout: async () => { await call('/logout', { method: 'POST' }); dispatchEvent(new Event(SIGNED_OUT)) },
  plans: async (): Promise<PlanSummary[]> => { await saving; return (await call('/plans')).json() },
  plan: async (id: string): Promise<PlanDetail> => { await saving; return (await call(`/plans/${encodeURIComponent(id)}`)).json() },
  file: async (id: string) => (await call(`/plans/${encodeURIComponent(id)}/file`)).blob(),
  addPlan: async (file: Blob, name: string): Promise<PlanDetail> =>
    (await call(`/plans?name=${encodeURIComponent(name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type || EXT[((file as File).name ?? name).split('.').pop()!.toLowerCase()] || 'application/octet-stream' } })).json(),
  savePlan: async (id: string, work: Work) => {
    const save = call(`/plans/${id}`, json('PUT', work))
    saving = save.catch(() => {})
    await save
  },
  deletePlan: async (id: string) => { await call(`/plans/${id}`, { method: 'DELETE' }) },
  read: async (id: string, q: { image: string; w: number; h: number }): Promise<Text[]> => (await call(`/plans/${id}/read`, json('POST', q))).json(),
  verify: async (id: string, q: VerifyRequest): Promise<Verdict> => (await call(`/plans/${id}/verify`, json('POST', q))).json(),
  risk: async (id: string): Promise<Analysis | null> => (await call(`/plans/${id}/risk`)).json(),
  saveRisk: async (id: string, a: Analysis) => { await call(`/plans/${id}/risk`, json('PUT', a)) },
  /** `local` is true when plans are kept on this computer */
  ai: async (): Promise<{ on: boolean; local: boolean }> => (await call('/ai')).json(),
  setAi: async (on: boolean): Promise<{ on: boolean }> => (await call('/ai', json('PUT', { on }))).json(),
  engineerRun: async (id: string): Promise<EngineerRun | null> => (await call(`/plans/${id}/engineer`)).json(),
  /** Runs the AI engineer, reporting each step as it happens */
  engineer: async (id: string, q: { design: Design; size: FireSize; image: string }, on: (e: EngineerEvent) => void, signal: AbortSignal) => {
    const r = await call(`/plans/${id}/engineer`, { ...json('POST', { ...q, design: await base64(await pack(q.design)) }), signal })
    const read = r.body!.pipeThrough(new TextDecoderStream()).getReader()
    let rest = '', ended = false
    for (;;) {
      const { done, value } = await read.read()
      if (done) break
      const lines = (rest + value).split('\n')
      rest = lines.pop()!
      for (const l of lines) if (l) { const e = JSON.parse(l) as EngineerEvent; ended ||= e.type === 'done' || e.type === 'error'; on(e) }
    }
    if (!ended) throw new Error('The connection to the server was lost before the AI engineer finished.')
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
