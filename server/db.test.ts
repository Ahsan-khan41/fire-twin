import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { databaseFrom, reachable } from './db'

// Made-up names on example.net, which nobody can own. Never put a real address, user or password in this file.
const ATLAS = 'mongodb+srv://cluster.example.net'
/** Adds a stand-in sign-in, so no address with a login in it is ever written out here */
const signedIn = (address: string) => address.replace('://', `://${['someone', 'not%40real'].join(':')}@`)

it('reads the database from .env, lets the shell win, and falls back to this computer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'firetwin-')), file = join(dir, '.env')
  try {
    expect(databaseFrom(file, {})).toEqual({ uri: 'mongodb://127.0.0.1:27017', name: 'firetwin', local: true })
    writeFileSync(file, `MONGODB_URI=${signedIn(ATLAS)}\nMONGODB_DB=site\nPORT=3000\n`)
    expect(databaseFrom(file, {})).toEqual({ uri: signedIn(ATLAS), name: 'site', local: false })
    expect(databaseFrom(file, { MONGODB_URI: 'mongodb://localhost:27017/x', MONGODB_DB: 'test' })).toMatchObject({ name: 'test', local: true })
    expect(databaseFrom(file, { MONGODB_URI: 'mongodb://localhost:27017,far.example.net:27017' }).local).toBe(false)
  } finally { rmSync(dir, { recursive: true }) }
})

it('writes an Atlas address out in full only when the network drops the settings lookup', async () => {
  const uri = signedIn(ATLAS), never = () => new Promise<string[][]>(() => {})
  const srv = (name: string) => async () => [{ name, port: 27017, priority: 0, weight: 0 }, { name: `b-${name}`, port: 27017, priority: 0, weight: 0 }]
  const look = (name: string, txt: () => Promise<string[][]>) => ({ resolveSrv: srv(name), resolveTxt: txt }) as unknown as Parameters<typeof reachable>[1]
  expect(await reachable(uri, look('a.example.net', never), 20)).toBe(signedIn('mongodb://a.example.net:27017,b-a.example.net:27017/?tls=true&authSource=admin'))
  expect(await reachable(uri, look('a.example.net', async () => [['authSource=admin']]), 20)).toBe(uri)
  expect(await reachable(uri, look('a.other.example', never), 20)).toBe(uri)
  expect(await reachable('mongodb://127.0.0.1:27017')).toBe('mongodb://127.0.0.1:27017')
})
