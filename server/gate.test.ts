// The sign-in, tested without a database.
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { gate, onlineFrom } from './gate'

const HOST = 'fire.example', password = 'only-for-this-test'
const app = (p: string) => express().use('/api', gate({ hosts: [HOST], password: p }, 20), (_req, res) => { res.json('secret') })
const server = createServer(app(password)), changed = createServer(app('another-test-password'))
beforeAll(() => Promise.all([server, changed].map((s) => new Promise<void>((r) => s.listen(0, '127.0.0.1', r)))))
afterAll(() => { server.close(); changed.close() })

const ask = (path: string, o: { method?: string; host?: string; cookie?: string; body?: unknown; to?: typeof server } = {}) => new Promise<{ status: number; body: string; cookie: string }>((done, fail) => {
  const q = request({ host: '127.0.0.1', port: ((o.to ?? server).address() as AddressInfo).port, path: `/api${path}`, method: o.method ?? 'GET',
    headers: { Host: o.host ?? HOST, 'Content-Type': 'application/json', ...(o.cookie && { Cookie: o.cookie }) } }, (res) => {
    let body = ''
    res.on('data', (d) => { body += d }).on('end', () => done({ status: res.statusCode!, body, cookie: res.headers['set-cookie']?.[0] ?? '' }))
  })
  q.on('error', fail).end(o.body ? JSON.stringify(o.body) : undefined)
})
const login = (p: string) => ask('/login', { method: 'POST', body: { password: p } })

it('lets nothing through without signing in', async () => {
  for (const [path, method] of [['/plans', 'GET'], ['/plans/x', 'DELETE'], ['/ai', 'PUT'], ['/LOGIN/x', 'POST']]) expect((await ask(path, { method })).status).toBe(401)
  expect(JSON.parse((await ask('/session')).body)).toEqual({ needed: true, in: false })
})

it('signs in with the right password only', async () => {
  const no = await login('wrong')
  expect([no.status, no.cookie]).toEqual([401, ''])
  const yes = await login(password)
  expect(yes.status).toBe(204)
  expect(yes.cookie).toMatch(/HttpOnly; Secure; SameSite=Lax/)
  const cookie = yes.cookie.split(';')[0]
  expect(await ask('/plans', { cookie })).toMatchObject({ status: 200, body: '"secret"' })
  // A cookie with a later end date, a stolen shape, or from before the password changed is refused.
  const [name, value] = cookie.split('='), [until, mac] = value.split('.')
  for (const bad of [`${name}=${Number(until) + 1}.${mac}`, `${name}=${until}.`, `${name}=${until}`, `${name}=`]) expect((await ask('/plans', { cookie: bad })).status).toBe(401)
  expect((await ask('/plans', { cookie, to: changed })).status).toBe(401)
})

it('limits how fast passwords can be guessed', async () => {
  const all = await Promise.all(Array.from({ length: 12 }, () => login('wrong')))
  expect(all.some((r) => r.status === 429)).toBe(true)
  expect((await login(password)).status).toBe(204)
})

it('answers only at its own address', async () => {
  expect((await ask('/session', { host: 'evil.example' })).status).toBe(403)
  expect((await ask('/session', { host: 'localhost' })).status).toBe(403)
})

it('will not go online without a good password', () => {
  const env = { RENDER: 'true', RENDER_EXTERNAL_HOSTNAME: 'a.onrender.com', NODE_ENV: 'production' }
  expect(onlineFrom({})).toBeNull()
  expect(() => onlineFrom(env)).toThrow(/APP_PASSWORD/)
  expect(() => onlineFrom({ ...env, APP_PASSWORD: 'short' })).toThrow(/APP_PASSWORD/)
  expect(() => onlineFrom({ ...env, APP_PASSWORD: password, NODE_ENV: '' })).toThrow(/development/)
  expect(() => onlineFrom({ RENDER: 'true' })).toThrow(/PUBLIC_HOST/)
  expect(onlineFrom({ ...env, APP_PASSWORD: password, PUBLIC_HOST: 'Fire.pk' })).toEqual({ hosts: ['a.onrender.com', 'fire.pk'], password })
})
