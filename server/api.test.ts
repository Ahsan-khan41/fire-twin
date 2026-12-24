// Runs against the local MongoDB in a throwaway database, which is dropped afterwards.
import { randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { MongoClient } from 'mongodb'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pack, unpack } from '../src/core/pack'
import { createApi } from './api'
import type { Work } from './schema'

const client = new MongoClient(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 2500, ignoreUndefined: true })
const db = client.db(`firetwin_test_${randomUUID().slice(0, 8)}`)
const server = createServer(express().use('/api', createApi(db)))
let base = ''
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api` })
afterAll(async () => { await db.dropDatabase(); await client.close(); server.close() })

const work: Work = {
  setup: { thick: 4, edits: [{ type: 'wall', x0: 1, y0: 2, x1: 3, y1: 2 }], scale: { x0: 0, y0: 0, x1: 100, y1: 0 }, metres: 24, toggles: { D1: false } },
  settings: { use: 'shop', storeys: 2, floor: 'ground', height: 3, sprinklers: false, alarm: true },
  patches: [{ widen: [{ id: 'S1', width: 1.5 }] }], fire: { x: 4, y: 5 }, size: 'fast', toFix: 3, lost: 2.4,
}
const run = { people: 10, out: 9, overcome: 1, inside: 0, clear: null, exitLost: 80, detected: 30, sprinkler: null }
const send = (path: string, method: string, body: unknown) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const upload = async (name = 'a.png', type = 'image/png') => fetch(`${base}/plans?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': type }, body: new Uint8Array([1, 2, 3]) })

it('stores a plan and returns it by ID', async () => {
  const p = await (await upload('Block A.png')).json()
  expect(p.id).toMatch(/^[0-9a-f-]{36}$/)
  expect((await send(`/plans/${p.id}`, 'PUT', work)).status).toBe(204)
  const back = await (await fetch(`${base}/plans/${p.id}`)).json()
  expect(back.work).toEqual(work)
  expect(new Uint8Array(await (await fetch(`${base}/plans/${p.id}/file`)).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  const row = (await (await fetch(`${base}/plans`)).json()).find((q: { id: string }) => q.id === p.id)
  expect(row).toMatchObject({ name: 'Block A.png', use: 'shop', toFix: 3, lost: 2.4, burns: 0 })
})

it('stores burns, numbers them in order and returns the recording intact', async () => {
  const p = await (await upload()).json()
  const recording = { name: 'x', layer: new Float32Array([1.5, 2.25]), room: new Int16Array([-1, 7, 9]), state: new Uint8Array([0, 3, 2]) }
  const body = { label: 'As drawn', settings: work.settings, size: 'fast', fire: { x: 1, y: 2 }, people: 10, runs: [run], recording: Buffer.from(await pack(recording)).toString('base64') }
  const made = await Promise.all([1, 2, 3].map(async () => (await send(`/plans/${p.id}/burns`, 'POST', body)).json()))
  expect(made.map((b) => b.n).sort()).toEqual([1, 2, 3])
  const list = await (await fetch(`${base}/plans/${p.id}/burns`)).json()
  expect(list.map((b: { n: number }) => b.n)).toEqual([1, 2, 3])
  expect(list[0].runs).toEqual([run])
  const got = await fetch(`${base}/plans/${p.id}/burns/${list[0].id}/recording`)
  expect(await unpack(new Uint8Array(await got.arrayBuffer()))).toEqual(recording)
  // A burn cannot be read through another plan's link
  const other = await (await upload()).json()
  expect((await fetch(`${base}/plans/${other.id}/burns/${list[0].id}/recording`)).status).toBe(404)
})

it('refuses unknown IDs, wrong files and invalid data', async () => {
  expect((await fetch(`${base}/plans/nope`)).status).toBe(404)
  expect((await send('/plans/nope', 'PUT', work)).status).toBe(404)
  expect((await upload('a.txt', 'text/plain')).status).toBe(415)
  const p = await (await upload()).json()
  expect((await send(`/plans/${p.id}`, 'PUT', { ...work, settings: { ...work.settings, use: 'casino' } })).status).toBe(400)
  expect((await send(`/plans/${p.id}`, 'PUT', { ...work, $where: '1' })).status).toBe(400)
})

it('refuses requests addressed to another host name', async () => {
  const { port } = server.address() as AddressInfo
  const status = await new Promise((r) => request({ host: '127.0.0.1', port, path: '/api/plans', headers: { Host: 'evil.example' } }, (res) => { res.resume(); r(res.statusCode) }).end())
  expect(status).toBe(403)
})
