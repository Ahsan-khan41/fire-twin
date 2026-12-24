// Uses a stand-in for the Claude API on this computer: nothing is sent to Anthropic, and nothing is billed.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import Anthropic from '@anthropic-ai/sdk'
import express from 'express'
import { MongoClient } from 'mongodb'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { Plan } from '../src/core/fixture'
import { buildModel } from '../src/core/geometry'
import { pack } from '../src/core/pack'
import { extractWalls, guessWallThickness } from '../src/core/plan'
import { createApi } from './api'
import { claudeFrom } from './claude'
import type { EngineerEvent } from './engineer'

const asked: any[] = []
let script: object[][] = []
const fake = createServer((req, res) => {
  let body = ''
  req.on('data', (d) => { body += d }).on('end', () => {
    asked.push(JSON.parse(body))
    const content = script.shift() ?? [{ type: 'text', text: 'Design 2 works best.' }]
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ id: `msg_${asked.length}`, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content, stop_reason: content.some((c: any) => c.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }))
  })
})
const mongo = new MongoClient(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 2500, ignoreUndefined: true })
const db = mongo.db(`firetwin_test_${randomUUID().slice(0, 8)}`)
const listen = (s: ReturnType<typeof createServer>) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)))
let base = '', claudeUrl = ''
const server = createServer(express().use('/api', createApi(db, () => ({ client: new Anthropic({ apiKey: 'test', baseURL: claudeUrl, maxRetries: 0 }), model: 'claude-sonnet-5-6' }))))
beforeAll(async () => { claudeUrl = `http://127.0.0.1:${await listen(fake)}`; base = `http://127.0.0.1:${await listen(server)}/api` })
afterAll(async () => { await db.dropDatabase(); await mongo.close(); server.close(); fake.close() })

const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const call = (id: string, idea: string, changes: object[]) => ({ type: 'tool_use', id, name: 'test_design', input: { idea, why: 'Shorter walk.', changes } })

it('sends nothing while off; once on, tests each idea with the burn and keeps the best measured design', async () => {
  const p = new Plan(16, 9).outer().rect(0, 6, 16, 0.16).rect(8, 0, 0.16, 6).gapH(3.5, 6, 0.9, 0.16).gapH(11.5, 6, 0.9, 0.16).gapV(15.76, 7, 1.2)
  const r = p.raster(), model = buildModel(extractWalls(r, guessWallThickness(r)), r, p.mPerPx, 'ground')!
  const settings = { use: 'office', storeys: 3, floor: 'ground', height: 3, sprinklers: false, alarm: false, people: 25 }
  const hall = model.rooms.reduce((a, b) => (b.y > a.y ? b : a))
  const plan = await (await fetch(`${base}/plans?name=a.png`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array([1]) })).json()
  const ask = async () => fetch(`${base}/plans/${plan.id}/engineer`, json('POST', { design: Buffer.from(await pack({ model, settings })).toString('base64'), image: 'AAAA', size: 'fast' }))

  expect((await (await fetch(`${base}/ai`)).json()).on).toBe(false)
  expect((await ask()).status).toBe(403)
  expect(asked).toHaveLength(0)

  await fetch(`${base}/ai`, json('PUT', { on: true }))
  script = [
    [call('t1', 'Exit in mid-air', [{ type: 'add_exit', x: 900, y: 900, width: 1.2 }])],
    [call('t2', 'Alarm only', [{ type: 'add_alarm' }])],
    [call('t3', 'West exit and alarm', [{ type: 'add_exit', x: hall.x - 6, y: hall.y, width: 1.2 }, { type: 'add_alarm' }])],
  ]
  const events = (await (await ask()).text()).trim().split('\n').map((l) => JSON.parse(l) as EngineerEvent)
  expect(events.map((e) => e.type)).toEqual(['baseline', 'testing', 'rejected', 'testing', 'attempt', 'testing', 'attempt', 'done'])
  const tries = events.flatMap((e) => (e.type === 'attempt' ? [e.attempt] : []))
  expect(tries[0].critical.length).toBeGreaterThan(0)
  expect(tries[1]).toMatchObject({ n: 2, critical: [], warnings: [], best: true })
  expect(events.at(-1)).toMatchObject({ type: 'done', best: 2, summary: 'Design 2 works best.' })

  expect(asked[0].model).toBe('claude-sonnet-5-6')
  expect(asked[0].messages[0].content[0].type).toBe('image')
  const sent = JSON.stringify(asked)
  expect(sent).not.toContain(plan.id)
  expect(sent).not.toContain('a.png')
  expect(sent).toMatch(/No clear stretch of outside wall/)

  const kept = await (await fetch(`${base}/plans/${plan.id}/engineer`)).json()
  expect(kept).toMatchObject({ best: 2, summary: 'Design 2 works best.' })
  expect(kept.attempts).toHaveLength(2)
}, 60000)

it('reads the writing on a plan, and says so when Claude cannot', async () => {
  const plan = await (await fetch(`${base}/plans?name=secret-name.png`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array([1]) })).json()
  const read = () => fetch(`${base}/plans/${plan.id}/read`, json('POST', { image: 'AAAA', w: 400, h: 300 }))
  await fetch(`${base}/ai`, json('PUT', { on: false }))
  const before = asked.length
  expect((await read()).status).toBe(403)
  expect(asked).toHaveLength(before)
  await fetch(`${base}/ai`, json('PUT', { on: true }))
  script = [[{ type: 'text', text: JSON.stringify({ lines: [{ text: ' BATH ', x: 100, y: 50 }, { text: 'OUTSIDE THE PICTURE', x: 900, y: 50 }] }) }], [{ type: 'text', text: 'not json' }]]
  expect(await (await read()).json()).toEqual([{ text: 'BATH', x: 100, y: 50 }])
  expect(asked.at(-1).output_config.format.type).toBe('json_schema')
  expect(JSON.stringify(asked.at(-1))).not.toContain('secret-name')
  const bad = await read()
  expect(bad.status).toBe(502)
  expect(JSON.stringify(await bad.json())).toContain('could not read this drawing')
})

it('has Claude check the exits only while AI is on, and drops labels it made up', async () => {
  const plan = await (await fetch(`${base}/plans?name=secret-name.png`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array([1]) })).json()
  const verify = () => fetch(`${base}/plans/${plan.id}/verify`, json('POST', { image: 'AAAA', w: 400, h: 300, floor: 'ground', marks: [{ id: 'D1', kind: 'door', width: 1.2, open: true }] }))
  await fetch(`${base}/ai`, json('PUT', { on: false }))
  const before = asked.length
  expect((await verify()).status).toBe(403)
  expect(asked).toHaveLength(before)
  await fetch(`${base}/ai`, json('PUT', { on: true }))
  const why = 'It is a window.'
  script = [[{ type: 'text', text: JSON.stringify({ marks: [{ id: 'D1', way_out: 'no', why }, { id: 'D9', way_out: 'no', why }], missed: [{ kind: 'exit', x: 10, y: 20, why }, { kind: 'exit', x: 999, y: 20, why }] }) }]]
  expect(await (await verify()).json()).toEqual({ marks: [{ id: 'D1', way_out: 'no', why }], missed: [{ kind: 'exit', x: 10, y: 20, why }] })
  expect(JSON.stringify(asked.at(-1))).toContain('D1: door, 1.20 m wide, counted as a way out')
  expect(JSON.stringify(asked.at(-1))).not.toContain('secret-name')
})

it('reads the key and model from .env', () => {
  const dir = mkdtempSync(join(tmpdir(), 'firetwin-')), file = join(dir, '.env')
  try {
    writeFileSync(file, 'ANTHROPIC_API_KEY=test-key\nANTHROPIC_MODEL=claude-sonnet-5-6\n')
    expect(claudeFrom(file)).toMatchObject({ model: 'claude-sonnet-5-6', client: { apiKey: 'test-key' } })
    writeFileSync(file, 'ANTHROPIC_API_KEY=other-key\nANTHROPIC_MODEL=\n')
    expect(claudeFrom(file)).toMatchObject({ model: 'claude-opus-5-6', client: { apiKey: 'other-key' } })
  } finally { rmSync(dir, { recursive: true }) }
})
