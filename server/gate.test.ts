import type { Request, Response } from 'express'
import { expect, it } from 'vitest'
import { gate, publicHosts } from './gate'

const allowed = (hosts: string[], host: string) => {
  let ok = false
  const res = { status: () => res, json: () => res }
  gate(hosts)({ headers: { host } } as Request, res as unknown as Response, () => { ok = true })
  return ok
}

it('answers only at its own address', () => {
  expect(['localhost:5199', '127.0.0.1', 'evil.example'].map((h) => allowed([], h))).toEqual([true, true, false])
  expect(['A.onrender.com', 'evil.example', 'localhost'].map((h) => allowed(['a.onrender.com'], h))).toEqual([true, false, false])
})

it('goes online only when it has a public address', () => {
  const env = { RENDER: 'true', RENDER_EXTERNAL_HOSTNAME: 'a.onrender.com', NODE_ENV: 'production' }
  expect(publicHosts({})).toEqual([])
  expect(publicHosts({ ...env, PUBLIC_HOST: 'Fire.pk' })).toEqual(['a.onrender.com', 'fire.pk'])
  expect(() => publicHosts({ ...env, NODE_ENV: '' })).toThrow(/development/)
  expect(() => publicHosts({ RENDER: 'true' })).toThrow(/PUBLIC_HOST/)
})
