import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { MongoClient } from 'mongodb'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pack } from '../src/core/pack'
import { createApi } from './api'

const client = new MongoClient(process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 2500, ignoreUndefined: true })
const db = client.db(`firetwin_test_${randomUUID().slice(0, 8)}`)
const server = createServer(express().use('/api', createApi(db)))
let base = ''
beforeAll(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api` })
afterAll(async () => { await db.dropDatabase(); await client.close(); server.close() })

const json = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const settings = { use: 'shop', storeys: 2, floor: 'ground', height: 3, sprinklers: false, alarm: true }
const run = { people: 10, out: 9, overcome: 1, inside: 0, clear: null, exitLost: 80, detected: 30, sprinkler: null }
const add = async (n: number) => {
  const p = await (await fetch(`${base}/plans?name=p${n}.png`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array([1, 2, n]) })).json()
  const recording = Buffer.from(await pack({ name: 'x', layer: new Float32Array([n]) })).toString('base64')
  expect((await json(`/plans/${p.id}/burns`, { label: 'As drawn', settings, size: 'fast', fire: { x: 1, y: 2 }, people: 10, runs: [run], recording })).status).toBeLessThan(300)
  return p.id as string
}
/** How many records each collection holds */
const held = async () => Object.fromEntries(await Promise.all((await db.listCollections().toArray()).map(async (c) => [c.name, await db.collection(c.name).countDocuments()] as const)))

it('deletes a plan with everything that belongs to it, and nothing else', async () => {
  const kept = await add(1), before = await held(), gone = await add(2)
  expect((await fetch(`${base}/plans/${gone}`, { method: 'DELETE' })).status).toBe(204)
  expect(await held()).toEqual(before)
  expect((await fetch(`${base}/plans/${gone}`)).status).toBe(404)
  expect((await fetch(`${base}/plans/${gone}`, { method: 'DELETE' })).status).toBe(404)
  expect(new Uint8Array(await (await fetch(`${base}/plans/${kept}/file`)).arrayBuffer())).toEqual(new Uint8Array([1, 2, 1]))
  expect((await (await fetch(`${base}/plans/${kept}/burns`)).json()).length).toBe(1)
})

it('sends no drawing to Claude while AI is off', async () => {
  const id = await add(3)
  expect((await json(`/plans/${id}/read`, { image: 'AAAA', w: 10, h: 10 })).status).toBe(403)
})
